'use strict';

const fs = require('node:fs');

module.exports = {
  apps: [
    {
      name: 'port-manager',
      script: 'server.js',
      cwd: __dirname,
      exec_mode: 'fork',
      instances: 1,
      env: {
        HOST: '127.0.0.1',
        PORT: 4000,
        PORTCTL_BIN:
          process.env.PORTCTL_BIN ||
          (fs.existsSync('/usr/local/bin/portctl') ? '/usr/local/bin/portctl' : 'portctl'),
        PORT_MANAGER_AUTH_MODE: process.env.PORT_MANAGER_AUTH_MODE || 'auto',
      },
    },
  ],
};
