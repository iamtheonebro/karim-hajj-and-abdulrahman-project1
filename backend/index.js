import express from "express";
import cors from "cors";
import multer from "multer";
import path from "path";
import fs from "fs";
import jwt from "jsonwebtoken";
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';

const app = express();
app.use(cors());
app.use(express.json());

// File upload setup
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ storage });

// SQLite Database
let db;
(async () => {
  db = await open({
    filename: './bookstore.db',
    driver: sqlite3.Database
  });

  // Create all tables
  await db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      CategoryID INTEGER PRIMARY KEY AUTOINCREMENT,
      CategoryName TEXT NOT NULL,
      Description TEXT
    );
    
    CREATE TABLE IF NOT EXISTS authors (
      AuthorID INTEGER PRIMARY KEY AUTOINCREMENT,
      AuthorName TEXT NOT NULL,
      Bio TEXT
    );
    
    CREATE TABLE IF NOT EXISTS books (
      BookID INTEGER PRIMARY KEY AUTOINCREMENT,
      Title TEXT NOT NULL,
      AuthorID INTEGER,
      CategoryID INTEGER,
      ISBN TEXT,
      Price REAL,
      Description TEXT,
      CoverImage TEXT,
      StockQuantity INTEGER DEFAULT 0,
      PublishedDate TEXT
    );
  `);

  // Add sample data if empty
  const bookCount = await db.get("SELECT COUNT(*) as count FROM books");
  if (bookCount.count === 0) {
    await db.run("INSERT INTO categories (CategoryName) VALUES ('Fantasy'), ('Dystopian'), ('Classic'), ('Horror'), ('Mystery')");
    await db.run("INSERT INTO authors (AuthorName) VALUES ('J.K. Rowling'), ('George Orwell'), ('Jane Austen'), ('Stephen King'), ('Agatha Christie')");
    await db.run(`INSERT INTO books (Title, AuthorID, CategoryID, Price, Description, StockQuantity) VALUES 
      ('Harry Potter', 1, 1, 19.99, 'Magic book', 50),
      ('1984', 2, 2, 12.99, 'Dystopian novel', 30),
      ('Pride and Prejudice', 3, 3, 9.99, 'Classic romance', 25)
    `);
  }
})();

// JWT Secret
const JWT_SECRET = process.env.JWT_SECRET || 'bookstore-secret';

// Authentication middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });
  
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
};

const isAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Admin access required' });
  }
};

// ========== AUTHENTICATION ==========
app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body;
  if (username === "admin" && password === "admin123") {
    const token = jwt.sign({ username: "admin", role: "admin", userId: 1 }, JWT_SECRET, { expiresIn: '24h' });
    res.json({ success: true, token, user: { username: "admin", role: "admin" } });
  } else {
    res.status(401).json({ success: false, message: 'Invalid username or password' });
  }
});

app.get("/api/auth/verify", authenticateToken, (req, res) => {
  res.json({ valid: true, user: req.user });
});

// ========== CATEGORIES ==========
app.get('/api/books/categories', async (req, res) => {
  try {
    const categories = await db.all("SELECT * FROM categories");
    res.json(categories);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ========== AUTHORS ==========
app.get('/api/authors', async (req, res) => {
  try {
    const authors = await db.all("SELECT * FROM authors ORDER BY AuthorName");
    res.json(authors);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ========== BOOKS ==========
app.get("/api/books", async (req, res) => {
  try {
    const books = await db.all(`
      SELECT b.*, c.CategoryName, a.AuthorName 
      FROM books b 
      LEFT JOIN categories c ON b.CategoryID = c.CategoryID
      LEFT JOIN authors a ON b.AuthorID = a.AuthorID
      ORDER BY b.BookID DESC
    `);
    res.json(books);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/books/:id', async (req, res) => {
  try {
    const book = await db.get(`
      SELECT b.*, c.CategoryName, a.AuthorName 
      FROM books b 
      LEFT JOIN categories c ON b.CategoryID = c.CategoryID
      LEFT JOIN authors a ON b.AuthorID = a.AuthorID
      WHERE b.BookID = ?
    `, [req.params.id]);
    
    if (book) {
      res.json(book);
    } else {
      res.status(404).json({ message: 'Book not found' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/books", authenticateToken, isAdmin, upload.single('image'), async (req, res) => {
  try {
    const { title, authorId, categoryId, isbn, price, description, stockQuantity, publishedDate } = req.body;
    const image = req.file ? req.file.filename : null;
    
    await db.run(
      `INSERT INTO books (Title, AuthorID, CategoryID, ISBN, Price, Description, CoverImage, StockQuantity, PublishedDate) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [title, authorId, categoryId, isbn, price, description, image, stockQuantity, publishedDate]
    );
    
    res.json({ success: true, message: 'Book created' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/books/:id", authenticateToken, isAdmin, upload.single('image'), async (req, res) => {
  try {
    const { title, authorId, categoryId, isbn, price, description, stockQuantity, publishedDate } = req.body;
    const image = req.file ? req.file.filename : null;
    
    if (image) {
      await db.run(
        `UPDATE books SET Title=?, AuthorID=?, CategoryID=?, ISBN=?, Price=?, Description=?, CoverImage=?, StockQuantity=?, PublishedDate=? WHERE BookID=?`,
        [title, authorId, categoryId, isbn, price, description, image, stockQuantity, publishedDate, req.params.id]
      );
    } else {
      await db.run(
        `UPDATE books SET Title=?, AuthorID=?, CategoryID=?, ISBN=?, Price=?, Description=?, StockQuantity=?, PublishedDate=? WHERE BookID=?`,
        [title, authorId, categoryId, isbn, price, description, stockQuantity, publishedDate, req.params.id]
      );
    }
    
    res.json({ success: true, message: 'Book updated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/books/:id", authenticateToken, isAdmin, async (req, res) => {
  try {
    await db.run("DELETE FROM books WHERE BookID = ?", [req.params.id]);
    res.json({ success: true, message: 'Book deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ========== DASHBOARD STATS ==========
app.get("/api/dashboard/stats", authenticateToken, isAdmin, async (req, res) => {
  try {
    const [totalBooks, totalCategories, totalAuthors, lowStock] = await Promise.all([
      db.get("SELECT COUNT(*) as count FROM books"),
      db.get("SELECT COUNT(*) as count FROM categories"),
      db.get("SELECT COUNT(*) as count FROM authors"),
      db.get("SELECT COUNT(*) as count FROM books WHERE StockQuantity < 10")
    ]);
    
    res.json({
      totalBooks: totalBooks.count,
      totalCategories: totalCategories.count,
      totalAuthors: totalAuthors.count,
      lowStock: lowStock.count
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create uploads directory
if (!fs.existsSync('uploads')) fs.mkdirSync('uploads');

app.listen(process.env.PORT || 5000, () => {
  console.log(`Server running on port ${process.env.PORT || 5000}`);
});