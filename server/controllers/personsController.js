// server/controllers/personsController.js
const pool = require('../db');
const fs = require('fs');
const path = require('path');
const sanitizeFilename = require('sanitize-filename');
const mime = require('mime-types');
require('dotenv').config();

const uploadDir = path.resolve(__dirname, '..', process.env.UPLOAD_DIR || '../uploads');

// ensure directory exists
function ensureDirSync(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

async function createPerson(req, res, next) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const { full_name, email, mobile, dob, gender, address } = req.body;
    if (!full_name || !email || !mobile || !dob) {
      return res.status(400).json({ message: 'Missing required personal fields' });
    }

    // Validate presence of all four files
    const required = ['profileimage', 'addressProof', 'govtId', 'resume'];
    const missing = required.filter(f => !req.files || !req.files[f] || !req.files[f].length);
    if (missing.length > 0) {
      return res.status(400).json({ message: `Missing files: ${missing.join(', ')}` });
    }

    // Insert person (folder_name and file columns will be updated after moving files)
    const [result] = await conn.query(
      `INSERT INTO persons (full_name, email, mobile, dob, gender, address) VALUES (?, ?, ?, ?, ?, ?)`,
      [full_name, email, mobile, dob, gender || 'Other', address || null]
    );
    const personId = result.insertId;

    // Build folder name and create folder
    const safeBase = sanitizeFilename(full_name).replace(/\s+/g, '_') || `person_${personId}`;
    const folderName = `${safeBase}_${personId}`;
    const folderPath = path.join(uploadDir, folderName);
    ensureDirSync(folderPath);

    // Move uploaded files into the folder and prepare DB path values
    const fileMap = {}; // keys: profile_image, address_proof, govt_id, resume

    // req.files has arrays for each field
    for (const field of Object.keys(req.files)) {
      const filesArr = req.files[field];
      if (!filesArr || !filesArr.length) continue;
      const f = filesArr[0]; // one file expected per field
      const src = path.join(uploadDir, f.filename);
      const dest = path.join(folderPath, f.filename);
      // move file
      fs.renameSync(src, dest);
      const relPath = `${folderName}/${f.filename}`;

      if (field === 'profileimage') fileMap.profile_image = relPath;
      else if (field === 'addressProof') fileMap.address_proof = relPath;
      else if (field === 'govtId') fileMap.govt_id = relPath;
      else if (field === 'resume') fileMap.resume = relPath;
    }

    // Update person row with folder_name and file paths
    await conn.query(
      `UPDATE persons SET folder_name = ?, profile_image = ?, address_proof = ?, govt_id = ?, resume = ? WHERE id = ?`,
      [folderName, fileMap.profile_image, fileMap.address_proof, fileMap.govt_id, fileMap.resume, personId]
    );

    await conn.commit();
    res.status(201).json({ message: 'Person created', id: personId });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
}

async function getAllPersons(req, res, next) {
  try {
    const recent = parseInt(req.query.recent || '0', 10);
    if (recent && recent > 0) {
      const [rows] = await pool.query(`SELECT id, full_name, email, mobile, created_at FROM persons ORDER BY created_at DESC LIMIT ?`, [recent]);
      return res.json(rows);
    }
    const [rows] = await pool.query(`SELECT id, full_name, email, mobile, created_at FROM persons ORDER BY created_at DESC`);
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

async function getPersonById(req, res, next) {
  try {
    const personId = req.params.id;
    const [[person]] = await pool.query(`SELECT * FROM persons WHERE id = ?`, [personId]);
    if (!person) return res.status(404).json({ message: 'Person not found' });

    // Construct full file URLs for frontend
    const baseUrl = `${req.protocol}://${req.get('host')}`; // e.g., http://localhost:5000
    const makeUrl = (rel) => rel ? `${baseUrl}/uploads/${rel}` : null;

    const files = {
      profile_image: makeUrl(person.profile_image),
      address_proof: makeUrl(person.address_proof),
      govt_id: makeUrl(person.govt_id),
      resume: makeUrl(person.resume)
    };

    res.json({ person, files });
  } catch (err) {
    next(err);
  }
}

async function updatePerson(req, res, next) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const personId = req.params.id;
    const { full_name, email, mobile, dob, gender, address, remove_fields } = req.body;

    if (!full_name || !email || !mobile || !dob) {
      return res.status(400).json({ message: 'Missing required personal fields' });
    }

    // Get current person record
    const [[person]] = await conn.query(`SELECT * FROM persons WHERE id = ?`, [personId]);
    if (!person) return res.status(404).json({ message: 'Person not found' });

    // Update basic fields
    await conn.query(
      `UPDATE persons SET full_name = ?, email = ?, mobile = ?, dob = ?, gender = ?, address = ? WHERE id = ?`,
      [full_name, email, mobile, dob, gender || 'Other', address || null, personId]
    );

    // Handle removals - remove_fields should be a JSON array of column names (profile_image, address_proof, govt_id, resume)
    if (remove_fields) {
      let toRemove = [];
      try { toRemove = JSON.parse(remove_fields); } catch (e) { toRemove = []; }
      if (Array.isArray(toRemove) && toRemove.length) {
        for (const col of toRemove) {
          if (!['profile_image','address_proof','govt_id','resume'].includes(col)) continue;
          if (person[col]) {
            const filePath = path.join(uploadDir, person[col]);
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
          }
          await conn.query(`UPDATE persons SET ${col} = NULL WHERE id = ?`, [personId]);
        }
      }
    }

    // Handle new uploaded files (req.files)
    if (req.files && Object.keys(req.files).length) {
      // Ensure folder exists (use existing folder or create one)
      let folderName = person.folder_name;
      if (!folderName) {
        const safeBase = sanitizeFilename(full_name).replace(/\s+/g, '_') || `person_${personId}`;
        folderName = `${safeBase}_${personId}`;
        await conn.query(`UPDATE persons SET folder_name = ? WHERE id = ?`, [folderName, personId]);
      }
      const folderPath = path.join(uploadDir, folderName);
      ensureDirSync(folderPath);

      // Map fieldnames to DB columns
      const mapping = {
        profileimage: 'profile_image',
        addressProof: 'address_proof',
        govtId: 'govt_id',
        resume: 'resume'
      };

      for (const field of Object.keys(req.files)) {
        const arr = req.files[field];
        if (!arr || !arr.length) continue;
        const f = arr[0];
        const src = path.join(uploadDir, f.filename);
        const dest = path.join(folderPath, f.filename);
        fs.renameSync(src, dest);
        const rel = `${folderName}/${f.filename}`;
        const col = mapping[field];
        if (col) {
          await conn.query(`UPDATE persons SET ${col} = ? WHERE id = ?`, [rel, personId]);
        }
      }
    }

    await conn.commit();
    res.json({ message: 'Person updated' });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
}

async function deletePerson(req, res, next) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const personId = req.params.id;
    const [[person]] = await conn.query(`SELECT folder_name FROM persons WHERE id = ?`, [personId]);
    if (!person) {
      await conn.commit();
      return res.json({ message: 'Person not found' });
    }

    if (person.folder_name) {
      const folderPath = path.join(uploadDir, person.folder_name);
      if (fs.existsSync(folderPath)) {
        // Node >=14 supports rmSync; fallback to recursive unlink if needed
        fs.rmSync(folderPath, { recursive: true, force: true });
      }
    }

    await conn.query(`DELETE FROM persons WHERE id = ?`, [personId]);

    await conn.commit();
    res.json({ message: 'Person deleted and folder removed' });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
}

async function downloadField(req, res, next) {
  try {
    const personId = req.params.id;
    const field = req.params.field;
    const allowed = ['profile_image','address_proof','govt_id','resume'];
    if (!allowed.includes(field)) return res.status(400).json({ message: 'Invalid file field' });

    const [[person]] = await pool.query(`SELECT ${field} FROM persons WHERE id = ?`, [personId]);
    if (!person || !person[field]) return res.status(404).json({ message: 'File not found' });

    const rel = person[field]; // e.g., folderName/uuid.ext
    const filePath = path.join(uploadDir, rel);
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: 'File missing on disk' });

    const filename = path.basename(rel);
    const contentType = mime.lookup(filePath) || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '')}"`);
    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
    stream.on('error', next);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createPerson,
  getAllPersons,
  getPersonById,
  updatePerson,
  deletePerson,
  downloadField
};
