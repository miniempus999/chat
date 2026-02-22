const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs-extra');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

// ========== KONFIGURASI DIRECTORY ==========
const dirs = ['./uploads'];
dirs.forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
});

// ========== FILE UPLOAD CONFIG ==========
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, './uploads'),
    filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ 
    storage,
    limits: { fileSize: 500 * 1024 * 1024 } // 500MB untuk video
});

// ========== DATABASE SEMENTARA ==========
let rooms = {
    'A-222': { 
        password: '123', 
        messages: [],
        users: [],
        createdAt: new Date().toISOString()
    }
};

let devices = {}; // Menyimpan info device
let adminSessions = new Set();

// ========== SOCKET.IO ==========
io.on('connection', (socket) => {
    console.log(`[SOCKET] Connected: ${socket.id}`);

    // ---------- CLIENT CHAT ----------
    socket.on('joinRoom', ({ username, room, password }) => {
        if (!rooms[room]) {
            rooms[room] = { 
                password, 
                messages: [], 
                users: [],
                createdAt: new Date().toISOString()
            };
        } else {
            if (rooms[room].password !== password) {
                socket.emit('error', 'Password room salah');
                return;
            }
        }

        socket.join(room);
        socket.username = username;
        socket.room = room;
        socket.role = 'user';

        rooms[room].users.push({ 
            id: socket.id, 
            username,
            joinedAt: new Date().toISOString()
        });

        socket.emit('roomJoined', { room, username });
        
        // TIDAK MENGIRIM HISTORY LAMA - KOSONGKAN
        socket.emit('loadMessages', []);

        io.to(room).emit('userJoined', {
            username,
            time: new Date().toLocaleTimeString('id-ID')
        });

        io.emit('adminUpdate', {
            type: 'userJoined',
            room,
            username,
            time: new Date().toISOString()
        });
    });

    // CHAT MESSAGE
    socket.on('chatMessage', (text) => {
        const room = socket.room;
        if (room && rooms[room]) {
            const messageData = {
                id: Date.now().toString(),
                username: socket.username,
                text: text,
                time: new Date().toLocaleTimeString('id-ID'),
                timestamp: new Date().toISOString(),
                type: 'text'
            };

            rooms[room].messages.push(messageData);
            if (rooms[room].messages.length > 200) {
                rooms[room].messages.shift();
            }

            io.to(room).emit('message', messageData);
            io.emit('adminMonitorMessage', {
                room,
                message: messageData
            });
        }
    });

    // UPLOAD FILE
    socket.on('uploadFile', (fileData) => {
        const room = socket.room;
        if (room && rooms[room]) {
            const messageData = {
                id: Date.now().toString(),
                username: socket.username,
                text: `📎 ${fileData.filename}`,
                fileUrl: fileData.fileUrl,
                type: 'file',
                time: new Date().toLocaleTimeString('id-ID')
            };

            rooms[room].messages.push(messageData);
            
            io.to(room).emit('message', messageData);
            io.emit('adminMonitorMessage', {
                room,
                message: {
                    ...messageData,
                    text: `[FILE] ${fileData.filename}`
                }
            });

            console.log(`[FILE] ${socket.username} di ${room}: ${fileData.filename}`);
        }
    });

    // ---------- DEVICE INFO ----------
    socket.on('deviceInfo', ({ userId, deviceInfo }) => {
        console.log(`📱 DEVICE INFO: ${userId} menggunakan ${deviceInfo.icon} ${deviceInfo.brand || ''} ${deviceInfo.model || ''}`);
        
        devices[userId] = {
            ...deviceInfo,
            lastSeen: new Date().toISOString(),
            socketId: socket.id
        };
        
        io.to('admin').emit('deviceInfoUpdate', {
            userId,
            deviceInfo: devices[userId]
        });
    });

    // ---------- ADMIN PANEL ----------
    socket.on('adminLogin', (password) => {
        if (password === 'admin123') {
            socket.role = 'admin';
            adminSessions.add(socket.id);
            socket.join('admin');
            socket.emit('adminAuthorized');
            
            const roomsList = Object.keys(rooms).map(room => ({
                name: room,
                userCount: rooms[room].users?.length || 0,
                messageCount: rooms[room].messages.length,
                createdAt: rooms[room].createdAt
            }));
            socket.emit('adminRoomsList', roomsList);
        } else {
            socket.emit('error', 'Password admin salah');
        }
    });

    socket.on('adminMonitorRoom', (roomName) => {
        if (socket.role === 'admin' && rooms[roomName]) {
            socket.emit('adminRoomMessages', {
                room: roomName,
                messages: rooms[roomName].messages,
                users: rooms[roomName].users
            });
        }
    });

    // ---------- DISCONNECT ----------
    socket.on('disconnect', () => {
        if (socket.role === 'admin') {
            adminSessions.delete(socket.id);
        }

        if (socket.room && rooms[socket.room]) {
            // Hapus user dari daftar
            rooms[socket.room].users = rooms[socket.room].users.filter(
                u => u.id !== socket.id
            );
            
            io.to(socket.room).emit('userLeft', {
                username: socket.username,
                time: new Date().toLocaleTimeString('id-ID')
            });
        }
    });
});

// ========== REST API ENDPOINTS ==========

// Upload file chat
app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }
    res.json({
        success: true,
        fileUrl: `/uploads/${req.file.filename}`,
        filename: req.file.originalname
    });
});

// Get all rooms
app.get('/api/admin/rooms', (req, res) => {
    const roomList = Object.keys(rooms).map(room => ({
        name: room,
        userCount: rooms[room].users?.length || 0,
        messageCount: rooms[room].messages.length,
        createdAt: rooms[room].createdAt
    }));
    res.json(roomList);
});

// Get all devices
app.get('/api/admin/devices', (req, res) => {
    res.json(devices);
});

// ========== ROUTING ==========
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/mobile', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'mobile.html'));
});

// ========== START SERVER ==========
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`=================================`);
    console.log(`🚀 Server berjalan di port ${PORT}`);
    console.log(`📱 Chat Client: http://localhost:${PORT}`);
    console.log(`🛠️ Admin Panel: http://localhost:${PORT}/admin.html`);
    console.log(`📱 Mobile: http://localhost:${PORT}/mobile`);
    console.log(`=================================`);
});