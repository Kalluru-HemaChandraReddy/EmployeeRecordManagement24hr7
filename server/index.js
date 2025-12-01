require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const personsRouter = require('./routes/persons');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve uploaded files statically at /uploads
const uploadDir = path.resolve(__dirname, process.env.UPLOAD_DIR || '../uploads');
app.use('/uploads', express.static(uploadDir));

// API routes
app.use('/api/persons', personsRouter);

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: err.message || 'Server error' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
