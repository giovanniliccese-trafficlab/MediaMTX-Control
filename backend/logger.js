const fs = require('fs');
const path = require('path');
const util = require('util');

const DATA_PATH = '/usr/src/app/data';
const LOG_FILE = path.join(DATA_PATH, 'app.log');

// Ensure data directory exists
if (!fs.existsSync(DATA_PATH)) {
    fs.mkdirSync(DATA_PATH, { recursive: true });
}

// Create a write stream (in append mode)
const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });

const logger = (level, ...args) => {
    const timestamp = new Date().toISOString();
    const message = args.map(arg => {
        if (typeof arg === 'object' && arg !== null) {
            return util.inspect(arg, { depth: null });
        }
        return arg;
    }).join(' ');

    const logMessage = `[${timestamp}] [${level.toUpperCase()}] ${message}\n`;

    // Write to the file
    logStream.write(logMessage);

    // Also write to the original console
    process.stdout.write(logMessage);
};

// --- Hijack Console ---
// This will redirect all console.log, .info, .warn, .error calls to our logger
// which writes to both the file and the original stdout/stderr.

console.log = (...args) => logger('info', ...args);
console.info = (...args) => logger('info', ...args);
console.warn = (...args) => logger('warn', ...args);
console.error = (...args) => logger('error', ...args);

// Handle process-level errors
process.on('uncaughtException', (err, origin) => {
    console.error('----- Uncaught Exception -----');
    console.error(err);
    console.error('----- Origin -----');
    console.error(origin);
    console.error('-----------------------------');
    // It's generally recommended to exit after an uncaught exception
    process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('----- Unhandled Rejection -----');
    console.error('Reason:', reason);
    console.error('Promise:', promise);
    console.error('-------------------------------');
});

console.log('Logger initialized. All console output will be written to app.log');

// No need to export anything as we are globally overriding console methods.
