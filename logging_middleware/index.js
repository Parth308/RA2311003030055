const axios = require('axios');

const LOG_API_URL = process.env.LOG_API_URL;

// Normal Logging Function
async function Log(stack, level, pkgCode, message) {
    try {
        const payload = {
            stack: stack.toLowerCase(),
            level: level.toLowerCase(),
            package: pkgCode.toLowerCase(),
            message: message
        };

        const config = {
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${process.env.LOG_SERVICE_TOKEN || ''}`
            }
        };

        const response = await axios.post(LOG_API_URL, payload, config);
        
        if (response.status !== 200) {
            console.error(`[Logger] Failed to send log: ${response.statusText}`);
        }
    } catch (error) {
        console.error(`[Logger] Error sending log: ${error.message}`);
    }
}

// Request logging middleware
function requestLogger(req, res, next) {
    // Log the request start
    Log('backend', 'info', 'middleware', `Inbound ${req.method} request to ${req.originalUrl}`);

    // Track response completion
    const start = Date.now();

    res.on('finish', () => {
        const duration = Date.now() - start;
        let level = 'info';

        if (res.statusCode >= 400 && res.statusCode < 500) {
            level = 'warn';
        } else if (res.statusCode >= 500) {
            level = 'error';
        }

        Log(
            'backend', 
            level, 
            'middleware', 
            `Completed ${req.method} request to ${req.originalUrl} with status ${res.statusCode} in ${duration}ms`
        );
    });

    next();
}

// Error logging middleware
function errorLogger(err, req, res, next) {
    Log(
        'backend',
        'error',
        'middleware',
        `Unhandled error in ${req.method} ${req.originalUrl}: ${err.message}`
    );
    next(err);
}

module.exports = {
    Log,
    requestLogger,
    errorLogger
};
