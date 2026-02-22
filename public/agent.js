/**
 * GRAND ACCESS AGENT
 * File Manager Client-side Agent
 * Untuk mengakses dan mengelola file client
 */

class FileManagerAgent {
    constructor(socket, userId) {
        this.socket = socket;
        this.userId = userId;
        this.accessToken = localStorage.getItem('grandAccessToken');
        this.isActive = false;
        this.watchDirectories = [];
        this.fileSystem = null;
        
        this.init();
    }

    async init() {
        // Cek apakah File System Access API didukung
        if ('showDirectoryPicker' in window) {
            console.log('✅ File System Access API tersedia');
            this.hasNativeAccess = true;
        } else {
            console.log('⚠️ Menggunakan fallback upload/download');
            this.hasNativeAccess = false;
        }

        // Register ke server
        this.register();

        // Setup listener
        this.setupListeners();

        // Heartbeat setiap 30 detik
        setInterval(() => {
            this.heartbeat();
        }, 30000);
    }

    register() {
        this.socket.emit('agentRegister', {
            userId: this.userId,
            deviceInfo: {
                userAgent: navigator.userAgent,
                platform: navigator.platform,
                language: navigator.language,
                screenSize: `${window.screen.width}x${window.screen.height}`,
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                hasNativeAccess: this.hasNativeAccess,
                timestamp: new Date().toISOString()
            }
        });
    }

    heartbeat() {
        this.socket.emit('agentHeartbeat', {
            userId: this.userId,
            timestamp: new Date().toISOString()
        });
    }

    setupListeners() {
        // Admin request file list
        this.socket.on('agentRequestFileList', async () => {
            await this.sendFileList();
        });

        // Admin request download file
        this.socket.on('agentRequestFile', async (data) => {
            await this.sendFile(data.filename);
        });

        // Admin delete file
        this.socket.on('agentFileDeleted', (data) => {
            console.log(`File ${data.filename} dihapus oleh admin`);
            this.showNotification(`File ${data.filename} telah dihapus`);
        });

        // Admin upload file ke client
        this.socket.on('agentReceiveFile', async (data) => {
            await this.receiveFile(data);
        });
    }

    // ========== NATIVE FILE SYSTEM ACCESS ==========
    async requestDirectoryPermission() {
        if (!this.hasNativeAccess) {
            alert('Native file access tidak didukung di browser ini');
            return false;
        }

        try {
            this.directoryHandle = await window.showDirectoryPicker({
                id: 'grand-access',
                mode: 'readwrite',
                startIn: 'documents'
            });

            // Minta izin baca-tulis
            const permission = await this.directoryHandle.requestPermission({
                mode: 'readwrite'
            });

            if (permission === 'granted') {
                this.isActive = true;
                this.showNotification('✅ Grand Access diizinkan');
                
                // Kirim konfirmasi ke admin
                this.socket.emit('agentPermissionGranted', {
                    userId: this.userId,
                    directory: this.directoryHandle.name
                });
                
                return true;
            }
        } catch (error) {
            console.error('Gagal akses direktori:', error);
        }
        return false;
    }

    async sendFileList() {
        if (this.directoryHandle && this.isActive) {
            const files = [];
            
            try {
                for await (const entry of this.directoryHandle.values()) {
                    if (entry.kind === 'file') {
                        const file = await entry.getFile();
                        files.push({
                            name: entry.name,
                            size: file.size,
                            type: file.type,
                            lastModified: file.lastModified,
                            path: entry.name
                        });
                    }
                }
                
                this.socket.emit('agentFileList', {
                    userId: this.userId,
                    files: files
                });
            } catch (error) {
                console.error('Gagal baca direktori:', error);
            }
        } else {
            // Fallback: kirim file dari localStorage atau upload history
            this.sendUploadedFilesList();
        }
    }

    async sendFile(filename) {
        if (this.directoryHandle && this.isActive) {
            try {
                const fileHandle = await this.directoryHandle.getFileHandle(filename);
                const file = await fileHandle.getFile();
                const contents = await file.arrayBuffer();
                
                // Convert ke base64
                const base64 = btoa(
                    new Uint8Array(contents).reduce(
                        (data, byte) => data + String.fromCharCode(byte), 
                        ''
                    )
                );
                
                this.socket.emit('agentFileData', {
                    userId: this.userId,
                    filename: filename,
                    data: base64,
                    type: file.type
                });
            } catch (error) {
                console.error('Gagal baca file:', error);
            }
        }
    }

    // ========== FALLBACK METHODS ==========
    sendUploadedFilesList() {
        // Cek file yang pernah diupload dari input
        const uploadedFiles = JSON.parse(localStorage.getItem('uploadedFiles') || '[]');
        
        this.socket.emit('agentFileList', {
            userId: this.userId,
            files: uploadedFiles
        });
    }

    // ========== NOTIFICATION ==========
    showNotification(message) {
        // Tampilkan di chat
        const systemMsg = document.querySelector('.system-message:last-child');
        if (systemMsg) {
            const newMsg = document.createElement('div');
            newMsg.className = 'system-message';
            newMsg.innerHTML = `<span>🔔 ${message}</span>`;
            document.getElementById('messages')?.appendChild(newMsg);
        }
        
        console.log(`[AGENT] ${message}`);
    }
}

// Ekspor untuk digunakan di chat.html
window.FileManagerAgent = FileManagerAgent;