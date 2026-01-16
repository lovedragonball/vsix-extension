const os = require('os');
const crypto = require('crypto');

// Get network interfaces for MAC address
const networkInterfaces = os.networkInterfaces();
let macAddress = '';
for (const [name, iface] of Object.entries(networkInterfaces)) {
    if (iface) {
        for (const info of iface) {
            if (!info.internal && info.mac && info.mac !== '00:00:00:00:00:00') {
                macAddress = info.mac;
                console.log('Found MAC:', info.mac, 'on', name);
                break;
            }
        }
    }
    if (macAddress) break;
}

// Create machine ID
const machineId = crypto.createHash('sha256')
    .update(os.hostname() + os.userInfo().username + macAddress)
    .digest('hex');

// Create machine hash with salt
const machineHash = crypto.createHash('sha256')
    .update(machineId + 'auto-accept-salt-2026')
    .digest('hex');

console.log('');
console.log('=== OWNER MACHINE HASH ===');
console.log('Hostname:', os.hostname());
console.log('Username:', os.userInfo().username);
console.log('MAC Address:', macAddress);
console.log('');
console.log('Machine Hash (add this to OWNER_MACHINE_HASHES):');
console.log(machineHash);
