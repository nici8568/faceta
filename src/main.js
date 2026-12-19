// Точка входа. Без аргументов открывается менеджер профилей.
// С --profile=<id> запускается отдельный процесс браузера для профиля:
// у каждого профиля свой процесс, своя папка данных, свои прокси и часовой пояс.
const { app } = require('electron');
const path = require('path');

const fs = require('fs');

const BASE = path.join(app.getPath('appData'), 'Faceta');
// перенос данных со старого названия (GhostBrowser)
const OLD = path.join(app.getPath('appData'), 'GhostBrowser');
try { if (!fs.existsSync(BASE) && fs.existsSync(path.join(OLD, 'profiles.json'))) fs.renameSync(OLD, BASE); } catch (e) { /* ignore */ }
const profileId = app.commandLine.getSwitchValue('profile');

app.setName('Faceta');
if (profileId) require('./browser/profile-main')(profileId, BASE);
else require('./manager/manager-main')(BASE);
