'use strict';

module.exports = {
  tmpdir() { return '/__web_tmp__'; },
  homedir() { return '/__web_home__'; },
  platform() { return 'browser'; },
  EOL: '\n'
};
