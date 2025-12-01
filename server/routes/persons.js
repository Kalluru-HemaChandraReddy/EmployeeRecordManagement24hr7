// server/routes/persons.js
const express = require('express');
const router = express.Router();
const personsController = require('../controllers/personsController');
const multer = require('multer');
const path = require('path');
require('dotenv').config();

// Upload directory (multer will first put files here; controllers move them into per-user folders)
const uploadDir = path.resolve(__dirname, '..', process.env.UPLOAD_DIR || '../uploads');

// Multer storage - generate unique filenames (UUID-like)
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uid = `${Date.now()}-${Math.round(Math.random()*1e9)}`;
    cb(null, `${uid}${ext}`);
  }
});

const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE || '5242880', 10); // 5MB default

function fileFilter(req, file, cb) {
  const allowed = /jpeg|jpg|png|gif|pdf|doc|docx/;
  const mimetypeOk = allowed.test(file.mimetype);
  const extOk = allowed.test(path.extname(file.originalname).toLowerCase());
  if (mimetypeOk && extOk) return cb(null, true);
  cb(new Error('Only images and documents (jpeg,png,gif,pdf,doc,docx) are allowed'));
}

const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE }, fileFilter });

// Named fields expected
const createFields = upload.fields([
  { name: 'profileimage', maxCount: 1 },
  { name: 'addressProof', maxCount: 1 },
  { name: 'govtId', maxCount: 1 },
  { name: 'resume', maxCount: 1 }
]);

// Use same fields for update (optional - clients can send any subset)
const updateFields = upload.fields([
  { name: 'profileimage', maxCount: 1 },
  { name: 'addressProof', maxCount: 1 },
  { name: 'govtId', maxCount: 1 },
  { name: 'resume', maxCount: 1 }
]);

// Routes
router.post('/', createFields, personsController.createPerson);
router.get('/', personsController.getAllPersons); // supports ?recent=10
router.get('/:id', personsController.getPersonById);
router.put('/:id', updateFields, personsController.updatePerson);
router.delete('/:id', personsController.deletePerson);

// Force-download endpoint
router.get('/download-file/:id/:field', personsController.downloadField);

module.exports = router;
