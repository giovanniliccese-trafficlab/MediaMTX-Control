const express = require('express');
require('./logger.js'); // Hijacks console.log and friends
const cors = require('cors');
const path = require('path');
const si = require('systeminformation');
const fs = require('fs');
const { exec } = require('child_process');
const http = require('http');
const yaml = require('js-yaml');
const multer = require('multer');

const app = express();
const PORT = 3000;
const DATA_PATH = '/usr/src/app/data'; // Path inside the container
const TASKS_FILE = path.join(DATA_PATH, 'tasks.json');
const CONFIG_FILE = path.join(DATA_PATH, 'config.json');
const UPLOADS_DIR = path.join(__dirname, '..', 'frontend', 'uploads');


// --- Multer Setup ---
// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, UPLOADS_DIR);
    },
    filename: function (req, file, cb) {
        // Use a timestamp to avoid name conflicts
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
});
const upload = multer({ storage: storage });


// Ensure data directory and files exist
if (!fs.existsSync(DATA_PATH)) {
    fs.mkdirSync(DATA_PATH, { recursive: true });
}
if (!fs.existsSync(TASKS_FILE)) {
    fs.writeFileSync(TASKS_FILE, JSON.stringify([]));
}
if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ theme: 'auto' }));
}


// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'frontend')));
// Serve uploaded files
app.use('/uploads', express.static(UPLOADS_DIR));

// --- API Endpoints ---

// --- Historical Stats Store ---
// Store stats in memory. Each entry is [timestamp, cpuLoad, ramPercentage]
let statsHistory = [];
const MAX_HISTORY_LENGTH = 3600; // Keep up to 1 hour of data at 1-second intervals

// System Stats
app.get('/api/system-stats', async (req, res) => {
    try {
        const cpu = await si.currentLoad();
        const mem = await si.mem();

        const usedRam = mem.total - (mem.available || mem.free);
        const ramPercentage = (usedRam / mem.total) * 100;
        const cpuLoad = cpu.currentLoad || 0;
        const timestamp = Date.now();

        // Add current data to history
        statsHistory.push([timestamp, cpuLoad, ramPercentage]);

        // Trim old data to prevent memory leak
        if (statsHistory.length > MAX_HISTORY_LENGTH) {
            statsHistory.shift();
        }

        // Filter history based on the requested time window
        const timeWindowSeconds = parseInt(req.query.timeWindow, 10) || 3600;
        const now = Date.now();
        const filteredHistory = statsHistory.filter(point => {
            return now - point[0] <= timeWindowSeconds * 1000;
        });


        const stats = {
            current: {
                cpu: { load: cpuLoad },
                ram: {
                    total: mem.total,
                    used: usedRam,
                    percentage: ramPercentage
                },
                gpu: []
            },
            history: filteredHistory
        };
        // Avoid logging this every second to keep the log clean
        // console.log('Successfully fetched system stats');
        res.json(stats);
    } catch (error) {
        console.error('Error fetching system stats:', error.message);
        res.status(500).json({ error: 'Failed to fetch system stats' });
    }
});

// MediaMTX Status
app.get('/api/mediamtx-status', (req, res) => {
    console.log('Attempting to fetch MediaMTX status...');
    const options = {
        hostname: '127.0.0.1',
        port: 9997,
        path: '/v3/info', // A valid API endpoint to check for connectivity
        method: 'GET',
        timeout: 2000 // 2 second timeout
    };

    const request = http.get(options, (apiRes) => {
        let data = '';
        apiRes.on('data', (chunk) => { data += chunk; });
        apiRes.on('end', () => {
            if (apiRes.statusCode >= 200 && apiRes.statusCode < 300) {
                console.log('MediaMTX is online.');
                res.json({ status: 'online' });
            } else {
                console.error(`MediaMTX API responded with status: ${apiRes.statusCode}`);
                res.json({ status: 'offline', error: `API responded with status: ${apiRes.statusCode}` });
            }
        });
    });

    request.on('timeout', () => {
        request.destroy();
        console.error('MediaMTX status check timed out.');
        res.json({ status: 'offline', error: 'Request timed out' });
    });

    request.on('error', (e) => {
        console.error(`Detailed error fetching MediaMTX status: ${e.message}`);
        res.json({ status: 'offline', error: e.message });
    });
});

// Tasks - DELETE ALL
app.delete('/api/tasks/all', (req, res) => {
    // 1. Read all tasks to stop any running ones
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error('Could not read tasks file before cleaning:', err);
             // If we can't read, we can still try to write an empty file
        } else {
            const tasks = JSON.parse(data);
            tasks.forEach(task => {
                if (task.pid) {
                    try {
                        process.kill(task.pid, 'SIGKILL');
                        console.log(`Stopped running task ${task.name} (PID: ${task.pid}) during clean all.`);
                    } catch (killErr) {
                        // Ignore error if process is already dead
                    }
                }
            });
        }
        
        // 2. Overwrite the tasks.json with an empty array
        fs.writeFile(TASKS_FILE, JSON.stringify([], null, 2), (writeErr) => {
            if (writeErr) {
                console.error('Error cleaning tasks file:', writeErr);
                return res.status(500).json({ error: 'Failed to clean all tasks' });
            }
            res.status(200).json({ message: 'All tasks have been successfully deleted.' });
        });
    });
});


// Tasks - Export
app.get('/api/tasks/export', (req, res) => {
    res.download(TASKS_FILE, 'tasks.json', (err) => {
        if (err) {
            console.error('Error exporting tasks:', err);
            res.status(500).json({ error: 'Failed to export tasks file' });
        }
    });
});

// Log Viewer
app.get('/api/log', (req, res) => {
    const LOG_FILE = path.join(DATA_PATH, 'app.log');
    fs.readFile(LOG_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error('Error reading log file:', err);
            return res.status(500).json({ error: 'Failed to read log file' });
        }
        res.type('text/plain').send(data);
    });
});

// Tasks - Import
app.post('/api/tasks/import', multer({ dest: DATA_PATH }).single('importFile'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No import file provided' });
    }

    const importFilePath = req.file.path;

    // 1. Read all current tasks to stop any running ones
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error('Could not read existing tasks file before import:', err);
             // still try to proceed
        } else {
            const tasks = JSON.parse(data);
            tasks.forEach(task => {
                if (task.pid) {
                    try {
                        process.kill(task.pid, 'SIGKILL');
                        console.log(`Stopped running task ${task.name} (PID: ${task.pid}) due to import.`);
                    } catch (killErr) {
                        // Ignore error if process is already dead
                    }
                }
            });
        }
        
        // 2. Overwrite the tasks.json with the uploaded file
        fs.rename(importFilePath, TASKS_FILE, (renameErr) => {
            if (renameErr) {
                console.error('Error overwriting tasks file:', renameErr);
                return res.status(500).json({ error: 'Failed to import tasks' });
            }
            res.status(200).json({ message: 'Tasks imported successfully. All running tasks have been stopped.' });
        });
    });
});

// Server Time
app.get('/api/server-time', (req, res) => {
    res.json({ time: new Date().toISOString() });
});

// Tasks - PUT update a task
app.put('/api/tasks/:id', (req, res) => {
    const { id } = req.params;
    const { name, inputFile, startTime, startPosition } = req.body;

    // --- CRITICAL: Sanitize input to prevent command injection ---
    const safeNameRegex = /^[a-zA-Z0-9_-]+$/;
    if (!safeNameRegex.test(name)) {
        return res.status(400).json({ error: 'Invalid stream name. Use only letters, numbers, underscores, and hyphens.' });
    }

    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) return res.status(500).json({ error: 'Failed to read tasks file' });
        
        let tasks = JSON.parse(data);
        const taskIndex = tasks.findIndex(t => t.id === id);

        if (taskIndex === -1) return res.status(404).json({ error: 'Task not found' });
        
        const task = tasks[taskIndex];

        // If the task is running, stop it before updating
        if (task.pid) {
            try {
                process.kill(task.pid, 'SIGKILL');
                console.log(`Stopped process with PID: ${task.pid} before updating.`);
            } catch (killErr) {
                console.error(`Failed to kill process with PID ${task.pid}:`, killErr.message);
            }
        }

        const now = new Date();
        const scheduledTime = startTime ? new Date(startTime) : null;

        // Validate scheduled time
        if (scheduledTime && scheduledTime < now) {
            return res.status(400).json({ error: 'Scheduled start time must be in the future.' });
        }
        
        // Update task details
        tasks[taskIndex] = {
            ...task,
            name,
            inputFile,
            startTime: scheduledTime ? scheduledTime.toISOString() : null,
            startPosition: startPosition || null,
            status: scheduledTime ? 'scheduled' : 'stopped', // Set to scheduled or stopped
            pid: null,
            totalRuntimeSeconds: 0 // Reset runtime on edit
        };

        fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2), (writeErr) => {
            if (writeErr) return res.status(500).json({ error: 'Failed to save updated task' });
            res.status(200).json(tasks[taskIndex]);
        });
    });
});

// Tasks - GET all
app.get('/api/tasks', (req, res) => {
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error('Error reading tasks file:', err);
            return res.status(500).json({ error: 'Failed to read tasks file' });
        }
        res.json(JSON.parse(data));
    });
});

// Helper function to start a task process
const startTaskProcess = (task) => {
    let inputFile = task.inputFile;
    let tempPlaylistFile = null;
    let command;
    const startPositionArg = task.startPosition ? `-ss ${task.startPosition}` : '';


    // Check if the input is a playlist (pipe-separated)
    if (inputFile.includes('|')) {
        const files = inputFile.split('|');
        const playlistContent = files.map(f => `file '${f}'`).join('\n');
        tempPlaylistFile = path.join(DATA_PATH, `playlist_${task.id}.txt`);
        fs.writeFileSync(tempPlaylistFile, playlistContent);
        
        // Use the playlist file with the concat demuxer. -ss is ignored for playlists.
        command = `ffmpeg -re -f concat -safe 0 -i "${tempPlaylistFile}" -c copy -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/${task.name}`;
    } else {
        // For a single file, add the start position argument if it exists
        command = `ffmpeg -re ${startPositionArg} -i "${inputFile}" -c copy -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/${task.name}`;
    }

    const process = exec(command);

    console.log(`Starting task "${task.name}" with PID ${process.pid}. Command: ${command}`);

    process.stderr.on('data', (data) => {
        console.error(`Task ${task.name} (PID: ${process.pid}) stderr: ${data}`);
    });

    process.on('close', (code) => {
        console.log(`Task ${task.name} (PID: ${process.pid}) exited with code ${code}`);

        // Read the latest task data to calculate final running time
        fs.readFile(TASKS_FILE, 'utf8', (readErr, data) => {
            if(readErr) {
                console.error(`Error reading tasks file on process close for task ${task.id}:`, readErr);
                // Fallback to a simple update if read fails
                updateTask(task.id, { status: code === 0 ? 'stopped' : 'error', pid: null, actualStartTime: null });
            } else {
                const tasks = JSON.parse(data);
                const latestTask = tasks.find(t => t.id === task.id);
                let totalRuntimeSeconds = 0;

                if (latestTask && latestTask.actualStartTime) {
                    const startTime = new Date(latestTask.actualStartTime);
                    const stopTime = new Date();
                    totalRuntimeSeconds = Math.round((stopTime - startTime) / 1000);
                }

                updateTask(task.id, { status: code === 0 ? 'stopped' : 'error', pid: null, actualStartTime: null, totalRuntimeSeconds });
            }

            // --- Cleanup: Remove the temporary playlist file ---
            if (tempPlaylistFile) {
                fs.unlink(tempPlaylistFile, (err) => {
                    if (err) console.error(`Failed to delete temporary playlist file ${tempPlaylistFile}:`, err);
                    else console.log(`Successfully deleted temporary playlist file: ${tempPlaylistFile}`);
                });
            }
        });
    });

    process.on('error', (err) => {
        console.error(`Failed to start task ${task.name}:`, err);
        updateTask(task.id, { status: 'error', pid: null });
    });

    // Update the task with the new PID, status, and actual start time
    updateTask(task.id, {
        pid: process.pid,
        status: 'running',
        command,
        actualStartTime: new Date().toISOString(),
        totalRuntimeSeconds: 0 // Reset on start
    });
};

// Helper function to update a task in the JSON file
const updateTask = (taskId, updates) => {
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error(`[updateTask] Error reading tasks file:`, err);
            return;
        }
        let tasks = JSON.parse(data);
        const taskIndex = tasks.findIndex(t => t.id === taskId);
        if (taskIndex !== -1) {
            tasks[taskIndex] = { ...tasks[taskIndex], ...updates };
            fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2), (writeErr) => {
                if (writeErr) {
                     console.error(`[updateTask] Error writing tasks file:`, writeErr);
                }
            });
        }
    });
};


// Tasks - POST create a new task
app.post('/api/tasks', (req, res) => {
    const { name, inputFile, startTime, startPosition } = req.body;

    // --- CRITICAL: Sanitize input to prevent command injection ---
    // Allow only letters, numbers, underscores, and hyphens.
    const safeNameRegex = /^[a-zA-Z0-9_-]+$/;
    if (!safeNameRegex.test(name)) {
        return res.status(400).json({ error: 'Invalid stream name. Use only letters, numbers, underscores, and hyphens.' });
    }

    if (!name || !inputFile) {
        return res.status(400).json({ error: 'Task name and input file are required' });
    }

    const now = new Date();
    const scheduledTime = startTime ? new Date(startTime) : null;

    // Validate scheduled time
    if (scheduledTime && scheduledTime < now) {
        return res.status(400).json({ error: 'Scheduled start time must be in the future.' });
    }

    const newTask = {
        id: Date.now().toString(),
        name,
        inputFile,
        startTime: scheduledTime ? scheduledTime.toISOString() : null,
        startPosition,
        pid: null,
        status: scheduledTime ? 'scheduled' : 'pending',
        totalRuntimeSeconds: 0 // Initialize runtime
    };

    // Start immediately if not scheduled
    if (!newTask.startTime) {
        startTaskProcess(newTask);
    }

    // Save the new task to the file
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ error: 'Failed to read tasks file' });
        }
        const tasks = JSON.parse(data);
        tasks.push(newTask);
        fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2), (writeErr) => {
            if (writeErr) {
                return res.status(500).json({ error: 'Failed to save new task' });
            }
            res.status(201).json(newTask);
        });
    });
});


// Tasks - POST stop a task
app.post('/api/tasks/:id/stop', (req, res) => {
    const { id } = req.params;
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) return res.status(500).json({ error: 'Failed to read tasks file' });
        
        const tasks = JSON.parse(data);
        const task = tasks.find(t => t.id === id);

        if (!task) return res.status(404).json({ error: 'Task not found' });
        if (!task.pid) return res.status(400).json({ error: 'Task is not running' });

        let totalRuntimeSeconds = 0;
        if (task.actualStartTime) {
            const startTime = new Date(task.actualStartTime);
            const stopTime = new Date();
            totalRuntimeSeconds = Math.round((stopTime - startTime) / 1000);
        }

        try {
            process.kill(task.pid, 'SIGKILL');
            console.log(`Stopped process with PID: ${task.pid}`);
            updateTask(id, { status: 'stopped', pid: null, actualStartTime: null, totalRuntimeSeconds });
            res.status(200).json({ message: 'Task stopped successfully' });
        } catch (killErr) {
            console.error(`Failed to kill process with PID ${task.pid}:`, killErr.message);
            // If it fails, the process might already be dead. Update status anyway.
            updateTask(id, { status: 'stopped', pid: null, actualStartTime: null, totalRuntimeSeconds });
            res.status(200).json({ message: 'Task was already stopped or failed to stop.' });
        }
    });
});

// Tasks - POST start a task
app.post('/api/tasks/:id/start', (req, res) => {
    const { id } = req.params;
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) return res.status(500).json({ error: 'Failed to read tasks file' });
        
        const tasks = JSON.parse(data);
        const task = tasks.find(t => t.id === id);

        if (!task) return res.status(404).json({ error: 'Task not found' });
        if (task.status === 'running') return res.status(400).json({ error: 'Task is already running' });

        console.log(`Force starting task: ${task.name}`);
        startTaskProcess(task);
        res.status(200).json({ message: 'Task started successfully' });
    });
});


// Tasks - DELETE a task
app.delete('/api/tasks/:id', (req, res) => {
    const { id } = req.params;

    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ error: 'Failed to read tasks file' });
        }
        let tasks = JSON.parse(data);
        const taskIndex = tasks.findIndex(t => t.id === id);

        if (taskIndex === -1) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const task = tasks[taskIndex];

        // Stop the ffmpeg process
        if (task.pid) {
            try {
                // Use 'SIGKILL' to force immediate termination
                process.kill(task.pid, 'SIGKILL');
                console.log(`Killed process with PID: ${task.pid}`);
            } catch (killErr) {
                console.error(`Failed to kill process with PID ${task.pid}:`, killErr.message);
                // The process might already be dead, which is not necessarily an error.
            }
        }

        tasks.splice(taskIndex, 1);

        fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ error: 'Failed to update tasks file' });
            }
            res.status(200).json({ message: 'Task deleted successfully' });
        });
    });
});


// Config - GET
app.get('/api/config', (req, res) => {
    fs.readFile(CONFIG_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ error: 'Failed to read config file' });
        }
        res.json(JSON.parse(data));
    });
});

// Config - POST
app.post('/api/config', upload.single('logoFile'), (req, res) => {
    // Read existing config to not lose any unset values
    let currentConfig = {};
    try {
        currentConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    } catch (e) {
        // Ignore error if file doesn't exist
    }

    // Combine with new data from the form body
    const newConfig = { ...currentConfig, ...req.body };

    // Handle logo file upload
    if (req.file) {
        // If a new file is uploaded, set its path as the logoUrl
        newConfig.logoUrl = `/uploads/${req.file.filename}`;
    } else if (!newConfig.logoUrl) {
        // If the logoUrl field is cleared and no new file is uploaded, remove it
        delete newConfig.logoUrl;
    }

    // Save the general app config
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(newConfig, null, 2));

    // Update mediamtx.yml
    try {
        const mtxPath = path.join(DATA_PATH, 'mediamtx.yml');
        const mtxConfig = yaml.load(fs.readFileSync(mtxPath, 'utf8'));

        mtxConfig.rtspAddress = `:${newConfig.rtspPort || 8554}`;
        
        // Add auth methods if user/pass are provided
        if (newConfig.rtspUser && newConfig.rtspPass) {
             mtxConfig.paths = mtxConfig.paths || {};
             mtxConfig.paths.all = {
                ...mtxConfig.paths.all,
                readUser: newConfig.rtspUser,
                readPass: newConfig.rtspPass
             };
        } else {
            // Remove auth if fields are cleared
             if (mtxConfig.paths && mtxConfig.paths.all) {
                delete mtxConfig.paths.all.readUser;
                delete mtxConfig.paths.all.readPass;
            }
        }

        fs.writeFileSync(mtxPath, yaml.dump(mtxConfig));
        res.status(200).json({ message: 'Configuration saved successfully. Please restart the service to apply MediaMTX changes.' });

    } catch (error) {
         console.error('Error updating mediamtx.yml:', error);
         return res.status(500).json({ error: 'Failed to update MediaMTX config' });
    }
});

// File Browser
app.get('/api/browse', (req, res) => {
    const browsePath = process.env.BROWSE_PATH || '/media';
    let currentPath = browsePath;
    let relativePath = req.query.path || '';

    // If a path is provided, join it to the base browse path
    if (relativePath) {
        currentPath = path.join(browsePath, relativePath);
    }

    // --- Security check to prevent directory traversal ---
    const resolvedPath = path.resolve(currentPath);
    const resolvedBrowsePath = path.resolve(browsePath);
    if (!resolvedPath.startsWith(resolvedBrowsePath)) {
        console.warn(`Access denied for path: ${resolvedPath} (base: ${resolvedBrowsePath})`);
        return res.status(403).json({ error: 'Access denied' });
    }

    fs.readdir(currentPath, { withFileTypes: true }, (err, dirents) => {
        if (err) {
            // Handle cases where a drive is configured but not mounted
            if (err.code === 'ENOENT') {
                console.warn(`Directory not found: ${currentPath}. It may not be mounted.`);
                return res.json([]); // Return empty list, not an error
            }
            console.error(`Error reading directory ${currentPath}:`, err);
            return res.status(500).json({ error: `Failed to read directory: ${err.message}` });
        }

        const items = dirents.map(dirent => ({
            name: dirent.name,
            path: path.join(relativePath, dirent.name),
            isDirectory: dirent.isDirectory(),
        }));
        
        res.json(items);
    });
});


// --- Scheduler ---
const checkScheduledTasks = () => {
    fs.readFile(TASKS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error('[Scheduler] Could not read tasks file:', err);
            return;
        }
        let tasks = JSON.parse(data);
        const now = new Date();
        let changed = false;

        tasks.forEach(task => {
            // Find tasks that are scheduled and ready to run
            if (task.status === 'scheduled' && new Date(task.startTime) <= now) {
                console.log(`[Scheduler] Preparing to start scheduled task: ${task.name}`);
                // Prevent re-triggering by immediately changing status in memory
                task.status = 'starting';
                changed = true;
                // Asynchronously start the process to not block the scheduler loop
                process.nextTick(() => startTaskProcess(task));
            }
        });

        // If a task was triggered, write the status change back to the file
        if (changed) {
            fs.writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2), (writeErr) => {
                if (writeErr) {
                     console.error(`[Scheduler] Error writing tasks file after status update:`, writeErr);
                }
            });
        }
    });
};


// --- Server ---
console.log('Preparing to start server...');
setTimeout(() => {
    app.listen(PORT, () => {
        console.log(`Server is running on http://localhost:${PORT}`);
        // Start the persistent scheduler after the server is up
        setInterval(checkScheduledTasks, 1000); // Check every second for precision
        console.log('Persistent task scheduler started.');
    });
}, 5000); // 5-second delay to allow Docker network to initialize
