const express = require('express');
const cors = require('cors');
const path = require('path');
const database = require('./database');
const { router } = require('./routes');

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(express.json());

app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api', router);

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

database.initDatabase();

app.listen(PORT, () => {
  console.log(`MBR污染模拟服务器已启动: http://localhost:${PORT}`);
});
