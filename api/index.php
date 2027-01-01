<?php
/**
 * PF2e Builder API — accounts and character storage.
 * All responses are JSON. POST requests must send the header "X-PF2E: 1" (blocks cross-site form posts).
 * The database tables are created on the first request, so setting up only needs an empty database and config.php.
 *
 * Routes (?r=...):
 *   GET  status                 is the server set up, can people sign up, can it send email
 *   GET  me                     current user or null
 *   POST register {email,name,password[,invite]}
 *   POST login    {email,password}
 *   POST logout
 *   POST forgot   {email}                    email a password-reset link (always answers ok)
 *   POST reset    {token,password}           set a new password from that link, logs you in
 *   POST account  {name?, current?, password?}   change display name and/or password
 *   POST delete_account {password}           delete the account and all its characters
 *   GET  prefs                  account preferences ({favFeats: [feat slugs]})
 *   POST prefs {favFeats}       replace the favorite feats
 *   GET  characters             list of your characters
 *   GET  character&id=N         one character (build + state + version)
 *   POST character {id?,name,build,state?,version?,force?}  create or update (state only replaced when sent);
 *                                            409 if another device saved a newer version since `version`
 *   POST character_state {id,state}         save live sheet state only
 *   POST delete {id}
 *   POST share {id,on}          turn a read-only share link on/off
 *   GET  shared&token=T         read-only shared character
 *
 * World (a party's shared pages; the GM is the party's owner, players are the owners of its member characters):
 *   GET  world_parties                       parties you can open the World of, as GM or player
 *   GET  world&party=P[&since=T]             pages you can see (all of them, or changed since T) + ids of all of them
 *   POST world_save {party,id,title,category,body,secret?,visible?,version?}   GM: any page; players: their own
 *   POST world_delete {party,id}
 *   POST world_upload {party,page,data}      a JPEG picture (base64) for a page; answers its id
 *   POST world_upload {party,page,kind:'pdf'|'map',name,size,upload,at,data}   a PDF or a big map picture (JPEG), sent in pieces of up to 1.5 MB
 *        (base64) starting at byte `at`; the last piece answers the file's id, the others {got}
 *   GET  world_file&id=F[&dl=1]              the picture or PDF, if you may see the page it is on
 *
 * Admin (accounts with users.is_admin = 1, or whose email is in config 'admin_emails'):
 *   GET  admin_overview | admin_users | admin_user&id=U | admin_parties
 *   POST admin_reset_link {id}               a one-time "set a new password" link for that account (24 hours)
 *   POST admin_set_admin {id,on}
 *   POST admin_delete_user {id,email}        email must match, as a typed confirmation
 *   POST admin_signups {mode,invite?}        open | invite | closed (overrides the config file)
 */
declare(strict_types=1);

// Where app/ (config.php, sessions) lives. Keep it outside public_html. Options, in order:
//  1. api/app-path.php that returns the absolute path, e.g. <?php return '/home/u123/domains/example.com/pf2e-app';
//  2. the PF2E_APP_DIR environment variable
//  3. ../../app relative to this file
$appDir = is_file(__DIR__ . '/app-path.php') ? (require __DIR__ . '/app-path.php') : (getenv('PF2E_APP_DIR') ?: dirname(__DIR__, 2) . '/app');

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function fail(int $code, string $msg, array $extra = []): never {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => $msg] + $extra, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function ok(array $data): never {
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

if (!is_file("$appDir/config.php")) {
    // Not set up yet: the site keeps working with characters saved in the browser.
    if (($_GET['r'] ?? '') === 'status') ok(['configured' => false]);
    fail(503, 'Accounts are not set up on this server yet');
}
$config = require "$appDir/config.php";

// Sessions: kept in app/sessions for 60 days, so players stay logged in on their tablets.
$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
$lifetime = 60 * 60 * 24 * 60;
$sessDir = "$appDir/sessions";
if (!is_dir($sessDir)) @mkdir($sessDir, 0700, true);
if (is_dir($sessDir) && is_writable($sessDir)) session_save_path($sessDir);
ini_set('session.gc_maxlifetime', (string)$lifetime);
ini_set('session.use_strict_mode', '1');
session_set_cookie_params(['lifetime' => $lifetime, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
session_name('pf2e_sid');
session_start();
// Keep the cookie alive while the player keeps using the site.
if (!empty($_SESSION['uid']) && (empty($_SESSION['renewed']) || $_SESSION['renewed'] < time() - 86400)) {
    $_SESSION['renewed'] = time();
    setcookie(session_name(), session_id(), ['expires' => time() + $lifetime, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
}

function isSqlite(): bool { global $config; return str_starts_with((string)$config['db_dsn'], 'sqlite:'); }
function db(): PDO {
    static $pdo = null;
    global $config;
    if ($pdo) return $pdo;
    try {
        $pdo = new PDO($config['db_dsn'], $config['db_user'] ?? null, $config['db_pass'] ?? null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
    } catch (PDOException $e) {
        error_log('PF2e API DB error: ' . $e->getMessage());
        fail(500, 'Database connection failed');
    }
    if (isSqlite()) $pdo->exec('PRAGMA foreign_keys = ON');
    ensureSchema($pdo);
    return $pdo;
}

/** Creates or upgrades the tables. Schema 2: character versions, password resets, attempt kinds. Schema 3: parties. Schema 4: saved encounters. Schema 5: homebrew (GM's own creatures). Schema 6: World pages and pictures. Schema 7: admins, last seen. Schema 8: account preferences (favorite feats). Schema 9: World page pictures and documents (PDF). */
function ensureSchema(PDO $pdo): void {
    $want = '12';
    try {
        $v = $pdo->query("SELECT v FROM app_meta WHERE k = 'schema'")->fetchColumn();
        if ($v === $want) return;
    } catch (PDOException $e) { /* first run */ }
    $lite = isSqlite();
    $ddl = $lite ? [
        "CREATE TABLE IF NOT EXISTS app_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL, created_at TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS characters (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT '', level INTEGER NOT NULL DEFAULT 1, class TEXT NOT NULL DEFAULT '', ancestry TEXT NOT NULL DEFAULT '', heritage TEXT NOT NULL DEFAULT '', build TEXT NOT NULL, state TEXT NOT NULL, share_token TEXT NULL UNIQUE, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_user ON characters(user_id)",
        "CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'login', attempted_at TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS password_resets (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS parties (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT '', code TEXT NOT NULL UNIQUE, locked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_party_owner ON parties(owner_id)",
        "CREATE TABLE IF NOT EXISTS party_members (party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE, character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE, joined_at TEXT NOT NULL, PRIMARY KEY (party_id, character_id))",
        "CREATE INDEX IF NOT EXISTS idx_member_char ON party_members(character_id)",
        "CREATE TABLE IF NOT EXISTS encounters (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, id))",
        "CREATE TABLE IF NOT EXISTS homebrew (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'creature', name TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, id))",
        "CREATE TABLE IF NOT EXISTS world_pages (party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE, id TEXT NOT NULL, author_id INTEGER NOT NULL, category TEXT NOT NULL DEFAULT 'note', title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (party_id, id))",
        "CREATE TABLE IF NOT EXISTS world_files (id TEXT PRIMARY KEY, party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE, page_id TEXT NOT NULL, uploader_id INTEGER NOT NULL, bytes INTEGER NOT NULL, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_wf_page ON world_files(party_id, page_id)",
    ] : [
        "CREATE TABLE IF NOT EXISTS app_meta (k VARCHAR(40) NOT NULL PRIMARY KEY, v VARCHAR(255) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS users (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, email VARCHAR(190) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL DEFAULT '', password_hash VARCHAR(255) NOT NULL, created_at DATETIME NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS characters (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, user_id INT UNSIGNED NOT NULL, name VARCHAR(120) NOT NULL DEFAULT '', level TINYINT UNSIGNED NOT NULL DEFAULT 1, class VARCHAR(60) NOT NULL DEFAULT '', ancestry VARCHAR(80) NOT NULL DEFAULT '', heritage VARCHAR(80) NOT NULL DEFAULT '', build MEDIUMTEXT NOT NULL, state MEDIUMTEXT NOT NULL, share_token VARCHAR(40) NULL UNIQUE, version INT UNSIGNED NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, INDEX idx_user (user_id), CONSTRAINT fk_char_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS login_attempts (ip VARCHAR(45) NOT NULL, kind VARCHAR(10) NOT NULL DEFAULT 'login', attempted_at DATETIME NOT NULL, INDEX idx_ip_time (ip, attempted_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS password_resets (token_hash CHAR(64) NOT NULL PRIMARY KEY, user_id INT UNSIGNED NOT NULL, expires_at DATETIME NOT NULL, INDEX idx_reset_user (user_id), CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS parties (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, owner_id INT UNSIGNED NOT NULL, name VARCHAR(100) NOT NULL DEFAULT '', code CHAR(6) NOT NULL UNIQUE, locked TINYINT(1) NOT NULL DEFAULT 0, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, INDEX idx_party_owner (owner_id), CONSTRAINT fk_party_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS party_members (party_id INT UNSIGNED NOT NULL, character_id INT UNSIGNED NOT NULL, joined_at DATETIME NOT NULL, PRIMARY KEY (party_id, character_id), INDEX idx_member_char (character_id), CONSTRAINT fk_pm_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE CASCADE, CONSTRAINT fk_pm_char FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS encounters (user_id INT UNSIGNED NOT NULL, id VARCHAR(40) NOT NULL, name VARCHAR(120) NOT NULL DEFAULT '', summary VARCHAR(255) NOT NULL DEFAULT '', data MEDIUMTEXT NOT NULL, version INT UNSIGNED NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (user_id, id), INDEX idx_enc_updated (user_id, updated_at), CONSTRAINT fk_enc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS homebrew (user_id INT UNSIGNED NOT NULL, id VARCHAR(40) NOT NULL, kind VARCHAR(20) NOT NULL DEFAULT 'creature', name VARCHAR(120) NOT NULL DEFAULT '', data MEDIUMTEXT NOT NULL, version INT UNSIGNED NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (user_id, id), CONSTRAINT fk_hb_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS world_pages (party_id INT UNSIGNED NOT NULL, id VARCHAR(40) NOT NULL, author_id INT UNSIGNED NOT NULL, category VARCHAR(20) NOT NULL DEFAULT 'note', title VARCHAR(150) NOT NULL DEFAULT '', body MEDIUMTEXT NOT NULL, secret MEDIUMTEXT NOT NULL, visible TINYINT(1) NOT NULL DEFAULT 0, version INT UNSIGNED NOT NULL DEFAULT 1, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (party_id, id), INDEX idx_wp_updated (party_id, updated_at), CONSTRAINT fk_wp_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        "CREATE TABLE IF NOT EXISTS world_files (id CHAR(24) NOT NULL PRIMARY KEY, party_id INT UNSIGNED NOT NULL, page_id VARCHAR(40) NOT NULL, uploader_id INT UNSIGNED NOT NULL, bytes INT UNSIGNED NOT NULL, width SMALLINT UNSIGNED NOT NULL DEFAULT 0, height SMALLINT UNSIGNED NOT NULL DEFAULT 0, created_at DATETIME NOT NULL, INDEX idx_wf_page (party_id, page_id), CONSTRAINT fk_wf_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    ];
    foreach ($ddl as $q) $pdo->exec($q);
    // Upgrades for databases made from the first schema.sql
    $hasCol = function (string $table, string $col) use ($pdo): bool {
        try { $pdo->query("SELECT $col FROM $table LIMIT 1"); return true; } catch (PDOException $e) { return false; }
    };
    if (!$hasCol('characters', 'version')) $pdo->exec($lite ? "ALTER TABLE characters ADD COLUMN version INTEGER NOT NULL DEFAULT 1" : "ALTER TABLE characters ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1");
    if (!$hasCol('login_attempts', 'kind')) $pdo->exec($lite ? "ALTER TABLE login_attempts ADD COLUMN kind TEXT NOT NULL DEFAULT 'login'" : "ALTER TABLE login_attempts ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'login'");
    if (!$hasCol('users', 'is_admin')) $pdo->exec($lite ? "ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0" : "ALTER TABLE users ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0");
    if (!$hasCol('users', 'last_seen_at')) $pdo->exec($lite ? "ALTER TABLE users ADD COLUMN last_seen_at TEXT NULL" : "ALTER TABLE users ADD COLUMN last_seen_at DATETIME NULL");
    if (!$hasCol('users', 'prefs')) $pdo->exec($lite ? "ALTER TABLE users ADD COLUMN prefs TEXT NULL" : "ALTER TABLE users ADD COLUMN prefs MEDIUMTEXT NULL");
    if (!$hasCol('world_pages', 'media')) $pdo->exec($lite ? "ALTER TABLE world_pages ADD COLUMN media TEXT NULL" : "ALTER TABLE world_pages ADD COLUMN media MEDIUMTEXT NULL");
    if (!$hasCol('world_files', 'kind')) $pdo->exec($lite ? "ALTER TABLE world_files ADD COLUMN kind TEXT NOT NULL DEFAULT 'img'" : "ALTER TABLE world_files ADD COLUMN kind VARCHAR(8) NOT NULL DEFAULT 'img'");
    if (!$hasCol('world_files', 'name')) $pdo->exec($lite ? "ALTER TABLE world_files ADD COLUMN name TEXT NOT NULL DEFAULT ''" : "ALTER TABLE world_files ADD COLUMN name VARCHAR(200) NOT NULL DEFAULT ''");
    // Schema 10: the game a party plays (pf, sf or both; empty: each character chooses), which its members' characters follow.
    if (!$hasCol('parties', 'game')) $pdo->exec($lite ? "ALTER TABLE parties ADD COLUMN game TEXT NOT NULL DEFAULT ''" : "ALTER TABLE parties ADD COLUMN game VARCHAR(4) NOT NULL DEFAULT ''");
    // Schema 11: the money a party uses (gold or credits; empty: what goes with the game).
    if (!$hasCol('parties', 'money')) $pdo->exec($lite ? "ALTER TABLE parties ADD COLUMN money TEXT NOT NULL DEFAULT ''" : "ALTER TABLE parties ADD COLUMN money VARCHAR(8) NOT NULL DEFAULT ''");
    // Schema 12: what a GM sends to characters (money in copper, items, a message), kept until the character's sheet has taken it.
    $pdo->exec($lite
        ? "CREATE TABLE IF NOT EXISTS gifts (id INTEGER PRIMARY KEY AUTOINCREMENT, party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE, character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE, cp INTEGER NOT NULL DEFAULT 0, items TEXT NOT NULL, sender TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, taken_at TEXT NULL)"
        : "CREATE TABLE IF NOT EXISTS gifts (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, party_id INT UNSIGNED NOT NULL, character_id INT UNSIGNED NOT NULL, cp BIGINT NOT NULL DEFAULT 0, items TEXT NOT NULL, sender VARCHAR(80) NOT NULL DEFAULT '', note VARCHAR(500) NOT NULL DEFAULT '', created_at DATETIME NOT NULL, taken_at DATETIME NULL, INDEX idx_gift_char (character_id, taken_at), INDEX idx_gift_party (party_id), CONSTRAINT fk_gift_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE CASCADE, CONSTRAINT fk_gift_char FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $pdo->prepare($lite ? "INSERT OR REPLACE INTO app_meta (k, v) VALUES ('schema', ?)" : "REPLACE INTO app_meta (k, v) VALUES ('schema', ?)")->execute([$want]);
}

function now(int $offset = 0): string { return gmdate('Y-m-d H:i:s', time() + $offset); }
function body(): array {
    $raw = file_get_contents('php://input', false, null, 0, 4_000_000);
    $GLOBALS['RAW_BODY'] = is_string($raw) ? $raw : '';
    if ($raw === '' || $raw === false) return [];
    $d = json_decode($raw, true);
    if (!is_array($d)) fail(400, 'Invalid JSON');
    return $d;
}
function me(): ?array {
    if (empty($_SESSION['uid'])) return null;
    $st = db()->prepare('SELECT id, email, name, is_admin FROM users WHERE id = ?');
    $st->execute([$_SESSION['uid']]);
    $u = $st->fetch();
    if (!$u) return null;
    // When people last used the site, for the admin page (written at most once an hour).
    if (empty($_SESSION['seen']) || $_SESSION['seen'] < time() - 3600) {
        $_SESSION['seen'] = time();
        db()->prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')->execute([now(), $u['id']]);
    }
    $out = ['id' => (int)$u['id'], 'email' => $u['email'], 'name' => $u['name']];
    if (isAdminRow($u)) $out['admin'] = true;
    return $out;
}
function isAdminRow(array $u): bool {
    global $config;
    $list = array_map('strtolower', array_map('trim', (array)($config['admin_emails'] ?? [])));
    return !empty($u['is_admin']) || in_array(strtolower((string)$u['email']), $list, true);
}
function needAdmin(): array {
    $u = needUser();
    if (empty($u['admin'])) fail(403, 'Only site admins can do this');
    return $u;
}
function meta(string $k, ?string $v = null): ?string {
    if ($v === null) {
        $st = db()->prepare('SELECT v FROM app_meta WHERE k = ?');
        $st->execute([$k]);
        $r = $st->fetchColumn();
        return $r === false ? null : (string)$r;
    }
    db()->prepare(isSqlite() ? 'INSERT OR REPLACE INTO app_meta (k, v) VALUES (?, ?)' : 'REPLACE INTO app_meta (k, v) VALUES (?, ?)')->execute([$k, $v]);
    return $v;
}
/** Who can make an account: set on the admin page, or else by the config file. */
function signupMode(): string {
    global $config;
    $m = meta('signups');
    if (in_array($m, ['open', 'invite', 'closed'], true)) return $m;
    return empty($config['allow_register']) ? 'closed' : (!empty($config['invite_code']) ? 'invite' : 'open');
}
function inviteCode(): string {
    global $config;
    $m = meta('invite_code');
    return $m !== null && $m !== '' ? $m : (string)($config['invite_code'] ?? '');
}
/** Removes an account and everything it owns (characters, parties and their Worlds, encounters, homebrew). */
function deleteUserData(int $uid): void {
    db()->prepare('DELETE FROM party_members WHERE character_id IN (SELECT id FROM characters WHERE user_id = ?)')->execute([$uid]);
    db()->prepare('DELETE FROM party_members WHERE party_id IN (SELECT id FROM parties WHERE owner_id = ?)')->execute([$uid]);
    $st = db()->prepare('SELECT id FROM parties WHERE owner_id = ?');
    $st->execute([$uid]);
    foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $pid) worldPurge((int)$pid);
    db()->prepare('DELETE FROM parties WHERE owner_id = ?')->execute([$uid]);
    db()->prepare('DELETE FROM encounters WHERE user_id = ?')->execute([$uid]);
    db()->prepare('DELETE FROM homebrew WHERE user_id = ?')->execute([$uid]);
    db()->prepare('DELETE FROM characters WHERE user_id = ?')->execute([$uid]);
    db()->prepare('DELETE FROM password_resets WHERE user_id = ?')->execute([$uid]);
    db()->prepare('DELETE FROM users WHERE id = ?')->execute([$uid]);
}
function needUser(): array {
    $u = me();
    if (!$u) fail(401, 'Please log in', ['loggedOut' => true]);
    return $u;
}
function logIn(int $uid): void {
    session_regenerate_id(true);
    $_SESSION['uid'] = $uid;
    $_SESSION['renewed'] = time();
}
function ip(): string { return substr($_SERVER['REMOTE_ADDR'] ?? 'unknown', 0, 45); }
function tooMany(string $kind, int $max): bool {
    $st = db()->prepare('SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND kind = ? AND attempted_at > ?');
    $st->execute([ip(), $kind, now(-15 * 60)]);
    return (int)$st->fetchColumn() >= $max;
}
function record(string $kind): void {
    db()->prepare('INSERT INTO login_attempts (ip, kind, attempted_at) VALUES (?, ?, ?)')->execute([ip(), $kind, now()]);
    if (random_int(1, 50) === 1) db()->prepare('DELETE FROM login_attempts WHERE attempted_at < ?')->execute([now(-86400)]);
}
function charSummary(array $build): array {
    return [
        'name' => mb_substr((string)($build['name'] ?? 'Unnamed'), 0, 120) ?: 'Unnamed',
        'level' => max(1, min(20, (int)($build['level'] ?? 1))),
        'class' => mb_substr((string)($build['class'] ?? ''), 0, 60),
        'ancestry' => mb_substr((string)($build['ancestry'] ?? ''), 0, 80),
        'heritage' => mb_substr((string)($build['heritage'] ?? ''), 0, 80),
    ];
}
function ownChar(int $id, int $uid): array {
    $st = db()->prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?');
    $st->execute([$id, $uid]);
    $c = $st->fetch();
    if (!$c) fail(404, 'Character not found');
    return $c;
}
function iso(string $dt): string { return str_replace(' ', 'T', $dt) . 'Z'; }
/** A field of the request body as JSON, exactly as sent: an empty {} stays {} (decoding to PHP arrays turns it into []). */
function exactJson(string $key, $default = null): string {
    $o = json_decode($GLOBALS['RAW_BODY'] ?? '', false);
    $v = is_object($o) && property_exists($o, $key) ? $o->$key : $default;
    return json_encode($v ?? $default, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}
/** Stored JSON back out, keeping {} as {}. */
function jsonOut(?string $s, bool $objectIfEmpty = false) {
    $v = json_decode((string)$s, false);
    if ($objectIfEmpty && (!$v || $v === [])) return new stdClass();
    return $v;
}
function charOut(array $c): array {
    return ['id' => (string)$c['id'], 'name' => $c['name'], 'build' => jsonOut($c['build']), 'state' => jsonOut($c['state'], true),
        'share_token' => $c['share_token'], 'version' => (int)$c['version'], 'updated' => iso($c['updated_at'])];
}
const GAMES = ['pf', 'sf', 'both'];
/** The game a character's parties play: null when it is in none, 'both' when they differ. */
function partyGameOf(int $charId): ?string {
    $st = db()->prepare('SELECT DISTINCT p.game FROM party_members m JOIN parties p ON p.id = m.party_id WHERE m.character_id = ?');
    $st->execute([$charId]);
    $g = array_values(array_filter($st->fetchAll(PDO::FETCH_COLUMN), fn($x) => in_array($x, GAMES, true)));
    return !$g ? null : (count($g) === 1 ? $g[0] : 'both');
}
const MONEY = ['gold', 'credits'];
/** The money a character's parties use: null when none set it, or when they differ. */
function partyMoneyOf(int $charId): ?string {
    $st = db()->prepare('SELECT DISTINCT p.money FROM party_members m JOIN parties p ON p.id = m.party_id WHERE m.character_id = ?');
    $st->execute([$charId]);
    $m = array_values(array_filter($st->fetchAll(PDO::FETCH_COLUMN), fn($x) => in_array($x, MONEY, true)));
    return count($m) === 1 ? $m[0] : null;
}
// ------------------------------------------------------------------ parties
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to mix up
function newCode(): string {
    for ($t = 0; $t < 20; $t++) {
        $c = '';
        for ($i = 0; $i < 6; $i++) $c .= CODE_CHARS[random_int(0, strlen(CODE_CHARS) - 1)];
        $st = db()->prepare('SELECT 1 FROM parties WHERE code = ?');
        $st->execute([$c]);
        if (!$st->fetchColumn()) return $c;
    }
    fail(500, 'Could not make a party code');
}
function cleanCode(string $c): string { return preg_replace('/[^A-Z0-9]/', '', strtoupper($c)); }
function ownParty(int $id, int $uid): array {
    $st = db()->prepare('SELECT * FROM parties WHERE id = ? AND owner_id = ?');
    $st->execute([$id, $uid]);
    $p = $st->fetch();
    if (!$p) fail(404, 'Party not found');
    return $p;
}
function ownEncounter(string $id, int $uid): ?array {
    $st = db()->prepare('SELECT * FROM encounters WHERE user_id = ? AND id = ?');
    $st->execute([$uid, $id]);
    return $st->fetch() ?: null;
}
function encOut(array $e): array {
    return ['id' => $e['id'], 'name' => $e['name'], 'summary' => $e['summary'], 'version' => (int)$e['version'], 'updated' => iso($e['updated_at']), 'data' => jsonOut($e['data'])];
}
function partyOut(array $p): array {
    $st = db()->prepare('SELECT COUNT(*) FROM party_members WHERE party_id = ?');
    $st->execute([$p['id']]);
    return ['id' => (string)$p['id'], 'name' => $p['name'], 'code' => $p['code'], 'locked' => (bool)$p['locked'], 'members' => (int)$st->fetchColumn(),
        'game' => in_array($p['game'] ?? '', GAMES, true) ? $p['game'] : '', 'money' => in_array($p['money'] ?? '', MONEY, true) ? $p['money'] : ''];
}

function giftOut(array $g): array {
    return ['id' => (string)$g['id'], 'cp' => (int)$g['cp'], 'items' => json_decode((string)$g['items'], true) ?: [], 'from' => $g['sender'], 'note' => $g['note'], 'at' => iso($g['created_at'])];
}
// ------------------------------------------------------------------ World
const WORLD_CATS = ['map', 'npc', 'place', 'event', 'lore', 'org', 'session', 'handout', 'note']; // map (GM only), person, location, event, lore, organization, session, other files, notes
const WORLD_PIN_TYPES = ['landmark', 'location', 'city', 'event', 'person',
    'club', 'casino', 'food', 'market', 'home', 'hotel', 'church', 'fight', 'clinic', 'crime', 'work', 'transport']; // the second row: maps with areas (a city)
// The first set of pin types, turned into the nearest current one when a map is saved.
const WORLD_PIN_OLD = ['town' => 'city', 'dungeon' => 'location', 'danger' => 'event', 'quest' => 'event', 'shop' => 'location', 'camp' => 'location', 'map' => 'location', 'other' => 'location'];
const WORLD_MAP_MAX = 25 * 1024 * 1024; // one map picture
const WORLD_QUOTA = 500 * 1024 * 1024; // pictures and documents per party
const WORLD_PDF_MAX = 40 * 1024 * 1024;  // one PDF
/** The party, and whether you are its GM. Players are the owners of its member characters; anyone else gets 403. */
function worldAccess(int $partyId, int $uid): array {
    $st = db()->prepare('SELECT * FROM parties WHERE id = ?');
    $st->execute([$partyId]);
    $p = $st->fetch();
    if (!$p) fail(404, 'Party not found');
    if ((int)$p['owner_id'] === $uid) return [$p, true];
    $st = db()->prepare('SELECT 1 FROM party_members m JOIN characters c ON c.id = m.character_id WHERE m.party_id = ? AND c.user_id = ? LIMIT 1');
    $st->execute([$partyId, $uid]);
    if (!$st->fetchColumn()) fail(403, 'You are not in this party');
    return [$p, false];
}
/** Pictures live outside the website, one folder per party, and are only handed out by world_file. */
function worldDir(int $partyId): string {
    global $appDir;
    $d = "$appDir/world/p$partyId";
    if (!is_dir($d)) @mkdir($d, 0700, true);
    return $d;
}
function worldPage(int $partyId, string $id): ?array {
    $st = db()->prepare('SELECT * FROM world_pages WHERE party_id = ? AND id = ?');
    $st->execute([$partyId, $id]);
    return $st->fetch() ?: null;
}
/** A page's pictures and documents: {pics:[{id,t,cap,w,h,hide}], docs:[{id,name,pages,bytes,thumb,hide}]}.
 *  The first picture is the page's cover (on a map page: the map). `t` and `thumb` are small copies for lists;
 *  `hide` (set by the GM) keeps one from the players. Map pages also have pins:[{id,x,y,type,label,note,page,map,pages,img,hide}]
 *  (x and y from 0 to 1 across the picture; page and map: the World page or other map the pin opens; pages: pages attached
 *  to the pin, such as the people and events of a city; img: the pin's own picture) and main
 *  (the map shown when the World opens). A map can also have areas (parts of it that light up and open, like a city's
 *  sections and districts): {geo, pic, items:{"K-9":{n,t,p,c}}}. geo: the file with their outlines; pic: the map picture they
 *  were drawn for; n, t, p: the GM's name, text and World page for an area; c: its close-up picture. Areas are put on a map
 *  from outside the app; in the app the GM only changes n, t and p. They can also have layers, lay:[{id,n,f,hide}]: coloured
 *  ground over the map, such as who controls what (f: the file with the shapes); `hide` keeps one for the GM. */
function worldMedia(?string $json): array {
    $m = $json ? json_decode($json, true) : null;
    $list = fn($k) => is_array($m[$k] ?? null) ? array_values($m[$k]) : [];
    $o = ['pics' => $list('pics'), 'docs' => $list('docs')];
    if ($list('pins')) $o['pins'] = $list('pins');
    if (!empty($m['main'])) $o['main'] = true;
    if (is_string($m['grp'] ?? null) && $m['grp'] !== '') $o['grp'] = $m['grp']; // the folder it is listed in
    if (is_array($m['areas'] ?? null) && !empty($m['areas']['geo'])) $o['areas'] = $m['areas'];
    return $o;
}
/** What players may see of a page's pictures, documents and pins: everything but what the GM hid. */
function worldMediaFor(array $m, bool $gm): array {
    if ($gm) return $m;
    $show = fn($x) => empty($x['hide']);
    $o = ['pics' => array_values(array_filter($m['pics'], $show)), 'docs' => array_values(array_filter($m['docs'], $show))];
    if (!empty($m['pins'])) $o['pins'] = array_values(array_filter($m['pins'], $show));
    if (!empty($m['main'])) $o['main'] = true;
    if (!empty($m['grp'])) $o['grp'] = $m['grp'];
    // Outlines and close-ups belong to the map picture: without it, there are none.
    if (!empty($m['areas']) && in_array($m['areas']['pic'] ?? '', array_column($o['pics'], 'id'), true)) {
        $o['areas'] = $m['areas'];
        $lay = array_values(array_filter((array)($m['areas']['lay'] ?? []), $show));
        if ($lay) $o['areas']['lay'] = $lay; else unset($o['areas']['lay']);
    }
    return $o;
}
/** Ids of the files a page's pictures and documents use. */
function worldMediaIds(array $m): array {
    $ids = [];
    foreach ($m['pics'] as $x) { $ids[] = $x['id'] ?? ''; $ids[] = $x['t'] ?? ''; }
    foreach ($m['docs'] as $x) { $ids[] = $x['id'] ?? ''; $ids[] = $x['thumb'] ?? ''; }
    foreach ($m['pins'] ?? [] as $x) $ids[] = $x['img'] ?? '';
    if (!empty($m['areas'])) { $ids[] = $m['areas']['geo'] ?? ''; foreach ((array)($m['areas']['items'] ?? []) as $x) $ids[] = $x['c'] ?? ''; foreach ((array)($m['areas']['lay'] ?? []) as $x) $ids[] = $x['f'] ?? ''; }
    return array_values(array_filter($ids));
}
/** A map's areas after an edit: what is stored, with the GM's names, texts and pages from the app. Nothing sent: as stored. */
function worldAreasIn($in, ?array $was): ?array {
    if (!$was) return null;
    $items = is_array($in) && is_array($in['items'] ?? null) ? $in['items'] : null;
    if ($items === null) return $was;
    foreach (($was['items'] ?? []) as $k => $x) {
        $new = is_array($items[$k] ?? null) ? $items[$k] : [];
        $keep = isset($x['c']) ? ['c' => $x['c']] : [];
        $n = mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($new['n'] ?? ''))), 0, 60);
        $t = mb_substr(trim(str_replace("\r", '', (string)($new['t'] ?? ''))), 0, 600);
        $pg = is_string($new['p'] ?? null) && preg_match('/^[A-Za-z0-9_-]{6,40}$/', $new['p']) ? $new['p'] : '';
        if ($n !== '') $keep['n'] = $n;
        if ($t !== '') $keep['t'] = $t;
        if ($pg !== '') $keep['p'] = $pg;
        $was['items'][$k] = $keep ?: new stdClass(); // {} rather than [] in the JSON
    }
    return $was;
}
/** Checks pictures and documents sent by the editor: only files uploaded to this page, at most 80 pictures and 40 documents. */
function worldMediaIn($in, int $partyId, string $pageId, bool $gm): array {
    $st = db()->prepare('SELECT id, kind, bytes, width, height FROM world_files WHERE party_id = ? AND page_id = ?');
    $st->execute([$partyId, $pageId]);
    $files = [];
    foreach ($st->fetchAll() as $f) $files[$f['id']] = $f;
    $img = fn($id) => is_string($id) && isset($files[$id]) && $files[$id]['kind'] === 'img' ? $id : '';
    $text = fn($v, $n) => mb_substr(trim(preg_replace('/\s+/u', ' ', (string)$v)), 0, $n);
    $out = ['pics' => [], 'docs' => []];
    $seen = [];
    foreach ((is_array($in['pics'] ?? null) ? $in['pics'] : []) as $x) {
        $id = $img($x['id'] ?? null);
        if (!$id || isset($seen[$id]) || count($out['pics']) >= 80) continue;
        $seen[$id] = true;
        $out['pics'][] = ['id' => $id, 't' => $img($x['t'] ?? null), 'cap' => $text($x['cap'] ?? '', 300),
            'w' => (int)$files[$id]['width'], 'h' => (int)$files[$id]['height'], 'hide' => $gm && !empty($x['hide'])];
    }
    foreach ((is_array($in['docs'] ?? null) ? $in['docs'] : []) as $x) {
        $id = (string)($x['id'] ?? '');
        if (!isset($files[$id]) || $files[$id]['kind'] !== 'pdf' || isset($seen[$id]) || count($out['docs']) >= 40) continue;
        $seen[$id] = true;
        $out['docs'][] = ['id' => $id, 'name' => $text($x['name'] ?? '', 150) ?: 'Document', 'pages' => max(0, min(100000, (int)($x['pages'] ?? 0))),
            'bytes' => (int)$files[$id]['bytes'], 'thumb' => $img($x['thumb'] ?? null), 'hide' => $gm && !empty($x['hide'])];
    }
    // Pins (maps, GM only): kept to the picture, at most 400.
    if ($gm) {
        $link = fn($v) => is_string($v) && preg_match('/^[A-Za-z0-9_-]{6,40}$/', $v) ? $v : '';
        $pins = []; $pinSeen = [];
        foreach ((is_array($in['pins'] ?? null) ? $in['pins'] : []) as $x) {
            if (!is_array($x) || count($pins) >= 400) continue;
            $px = $x['x'] ?? null; $py = $x['y'] ?? null;
            if (!is_numeric($px) || !is_numeric($py) || $px < 0 || $px > 1 || $py < 0 || $py > 1) continue;
            $pid = is_string($x['id'] ?? null) && preg_match('/^[a-z0-9]{4,16}$/', $x['id']) ? $x['id'] : bin2hex(random_bytes(4));
            if (isset($pinSeen[$pid])) continue;
            $pinSeen[$pid] = true;
            $note = mb_substr(trim(str_replace("\r", '', (string)($x['note'] ?? ''))), 0, 600);
            $att = [];
            foreach (array_slice(is_array($x['pages'] ?? null) ? array_values($x['pages']) : [], 0, 60) as $a) { $a = $link($a); if ($a && !in_array($a, $att, true)) $att[] = $a; }
            $pin = ['id' => $pid, 'x' => round((float)$px, 5), 'y' => round((float)$py, 5),
                'type' => in_array($x['type'] ?? '', WORLD_PIN_TYPES, true) ? $x['type'] : (WORLD_PIN_OLD[$x['type'] ?? ''] ?? 'location'),
                'label' => $text($x['label'] ?? '', 80), 'note' => $note, 'page' => $link($x['page'] ?? ''), 'map' => $link($x['map'] ?? ''),
                'hide' => !empty($x['hide'])];
            if ($att) $pin['pages'] = $att;
            if ($img($x['img'] ?? null)) $pin['img'] = $x['img']; // its picture
            $pins[] = $pin;
        }
        if ($pins) $out['pins'] = $pins;
        if (!empty($in['main'])) $out['main'] = true;
    }
    return $out;
}
function worldPageOut(array $w, bool $gm): array {
    $o = ['id' => $w['id'], 'title' => $w['title'], 'category' => $w['category'], 'body' => $w['body'], 'visible' => (bool)$w['visible'],
        'author' => (string)$w['author_id'], 'version' => (int)$w['version'], 'created' => iso($w['created_at']), 'updated' => iso($w['updated_at']),
        'media' => worldMediaFor(worldMedia($w['media'] ?? null), $gm)];
    if ($gm) $o['secret'] = $w['secret']; // never sent to players
    return $o;
}
function worldFilePath(int $partyId, array $f): string {
    return worldDir($partyId) . '/' . $f['id'] . (['pdf' => '.pdf', 'areas' => '.json'][$f['kind'] ?? 'img'] ?? '.jpg');
}
/** Deletes files of a page (all of them, or those its text, GM notes, pictures and documents no longer use). */
function worldDropFiles(int $partyId, string $pageId, ?string $keepIn = null): void {
    $st = db()->prepare('SELECT id, kind, created_at FROM world_files WHERE party_id = ? AND page_id = ?');
    $st->execute([$partyId, $pageId]);
    foreach ($st->fetchAll() as $f) {
        // Files added in the last hour may belong to an edit that isn't saved yet.
        if ($keepIn !== null && (str_contains($keepIn, $f['id']) || $f['created_at'] > now(-3600))) continue;
        @unlink(worldFilePath($partyId, $f));
        db()->prepare('DELETE FROM world_files WHERE id = ?')->execute([$f['id']]);
    }
}
/** Deletes files older than a day that no page uses (added to an edit that was never saved, or taken out of one). */
function worldSweep(int $partyId): void {
    $st = db()->prepare('SELECT id, kind, page_id FROM world_files WHERE party_id = ? AND created_at < ?');
    $st->execute([$partyId, now(-86400)]);
    $byPage = [];
    foreach ($st->fetchAll() as $f) $byPage[$f['page_id']][] = $f;
    foreach ($byPage as $pageId => $files) {
        $w = worldPage($partyId, (string)$pageId);
        $keep = $w ? $w['body'] . "\n" . $w['secret'] . "\n" . implode(' ', worldMediaIds(worldMedia($w['media'] ?? null))) : '';
        foreach ($files as $f) {
            if (str_contains($keep, $f['id'])) continue;
            @unlink(worldFilePath($partyId, $f));
            db()->prepare('DELETE FROM world_files WHERE id = ?')->execute([$f['id']]);
        }
    }
}
function worldPurge(int $partyId): void {
    global $appDir;
    $d = "$appDir/world/p$partyId";
    if (is_dir($d)) { foreach (glob("$d/*") ?: [] as $f) @unlink($f); @rmdir($d); }
    db()->prepare('DELETE FROM world_files WHERE party_id = ?')->execute([$partyId]);
    db()->prepare('DELETE FROM world_pages WHERE party_id = ?')->execute([$partyId]);
}

function siteUrl(): string {
    global $config, $https;
    if (!empty($config['site_url'])) return rtrim((string)$config['site_url'], '/');
    $dir = rtrim(dirname(dirname($_SERVER['SCRIPT_NAME'] ?? '/api/index.php')), '/');
    return ($https ? 'https' : 'http') . '://' . ($_SERVER['HTTP_HOST'] ?? 'localhost') . $dir;
}
function mailFrom(): string {
    global $config;
    return (string)($config['mail_from'] ?? $config['smtp_user'] ?? ('noreply@' . preg_replace('/^www\./', '', $_SERVER['HTTP_HOST'] ?? 'localhost')));
}
function canMail(): bool { global $config; return !empty($config['smtp_host']) || !empty($config['mail_log']) || !empty($config['use_php_mail']); }

/** Sends a plain-text email via SMTP (config smtp_*), a log file (local testing) or PHP mail(). */
function sendMail(string $to, string $subject, string $text): bool {
    global $config;
    $from = mailFrom();
    $fromName = (string)($config['mail_from_name'] ?? '2nd Person Gaming');
    if (!empty($config['mail_log'])) {
        return (bool)file_put_contents($config['mail_log'], "To: $to\nSubject: $subject\n\n$text\n----\n", FILE_APPEND);
    }
    $headers = [
        'From' => "$fromName <$from>", 'Reply-To' => $from, 'MIME-Version' => '1.0',
        'Content-Type' => 'text/plain; charset=UTF-8', 'Content-Transfer-Encoding' => '8bit',
        'Date' => date('r'), 'Message-ID' => '<' . bin2hex(random_bytes(12)) . '@' . substr(strrchr($from, '@'), 1) . '>',
    ];
    $subjectEnc = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    if (empty($config['smtp_host'])) {
        $h = '';
        foreach ($headers as $k => $v) $h .= "$k: $v\r\n";
        return mail($to, $subjectEnc, $text, $h, '-f' . $from);
    }
    $port = (int)($config['smtp_port'] ?? 465);
    $secure = $config['smtp_secure'] ?? ($port === 465 ? 'ssl' : 'tls');
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $fp = @stream_socket_client(($secure === 'ssl' ? 'ssl://' : 'tcp://') . $config['smtp_host'] . ':' . $port, $errno, $errstr, 15, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) { error_log("PF2e mail: cannot connect ($errstr)"); return false; }
    stream_set_timeout($fp, 20);
    $read = function () use ($fp): string {
        $out = '';
        while (($line = fgets($fp, 1024)) !== false) { $out .= $line; if (strlen($line) < 4 || $line[3] === ' ') break; }
        return $out;
    };
    $cmd = function (?string $c, array $codes) use ($fp, $read): string {
        if ($c !== null) fwrite($fp, $c . "\r\n");
        $r = $read();
        if (!in_array((int)substr($r, 0, 3), $codes, true)) throw new RuntimeException(trim(($c && str_starts_with($c, 'AUTH') ? 'AUTH' : (string)$c) . ' -> ' . $r));
        return $r;
    };
    try {
        $helo = 'EHLO ' . preg_replace('/[^a-z0-9.-]/i', '', $_SERVER['HTTP_HOST'] ?? 'localhost');
        $cmd(null, [220]);
        $cmd($helo, [250]);
        if ($secure === 'tls') { // 'none' only for local testing
            $cmd('STARTTLS', [220]);
            if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) throw new RuntimeException('STARTTLS failed');
            $cmd($helo, [250]);
        }
        $cmd('AUTH LOGIN', [334]);
        $cmd(base64_encode((string)$config['smtp_user']), [334]);
        $cmd(base64_encode((string)$config['smtp_pass']), [235]);
        $cmd("MAIL FROM:<$from>", [250]);
        $cmd("RCPT TO:<$to>", [250, 251]);
        $cmd('DATA', [354]);
        $msg = "To: <$to>\r\nSubject: $subjectEnc\r\n";
        foreach ($headers as $k => $v) $msg .= "$k: $v\r\n";
        $msg .= "\r\n" . preg_replace('/^\./m', '..', str_replace("\n", "\r\n", str_replace("\r\n", "\n", $text)));
        $cmd($msg . "\r\n.", [250]);
        $cmd('QUIT', [221]);
        fclose($fp);
        return true;
    } catch (Throwable $e) {
        error_log('PF2e mail: ' . $e->getMessage());
        @fclose($fp);
        return false;
    }
}

$route = $_GET['r'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];
if ($method === 'POST') {
    if (($_SERVER['HTTP_X_PF2E'] ?? '') !== '1') fail(403, 'Missing request header');
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin && parse_url($origin, PHP_URL_HOST) !== parse_url('//' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST)) fail(403, 'Cross-site request blocked');
}

switch ("$method $route") {
    case 'GET status':
        db();
        $mode = signupMode();
        ok(['configured' => true, 'register' => $mode !== 'closed', 'invite' => $mode === 'invite', 'mail' => canMail()]);

    case 'GET me':
        ok(['user' => me()]);

    case 'POST register':
        $mode = signupMode();
        if ($mode === 'closed') fail(403, 'Sign-ups are closed. Ask your GM for an account.');
        if (tooMany('register', 10)) fail(429, 'Too many sign-ups from here. Try again in 15 minutes.');
        $b = body();
        if ($mode === 'invite' && (inviteCode() === '' || !hash_equals(inviteCode(), trim((string)($b['invite'] ?? ''))))) { record('register'); fail(403, 'Wrong or missing invite code'); }
        $email = strtolower(trim((string)($b['email'] ?? '')));
        $pass = (string)($b['password'] ?? '');
        $name = mb_substr(trim((string)($b['name'] ?? '')), 0, 100);
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 190) fail(400, 'Enter a valid email address');
        if (strlen($pass) < 8) fail(400, 'Password must be at least 8 characters');
        if (strlen($pass) > 200) fail(400, 'Password is too long');
        $st = db()->prepare('SELECT 1 FROM users WHERE email = ?');
        $st->execute([$email]);
        if ($st->fetch()) fail(409, 'An account with this email already exists. Log in, or use "Forgot password".');
        record('register');
        db()->prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
            ->execute([$email, $name ?: explode('@', $email)[0], password_hash($pass, PASSWORD_DEFAULT), now()]);
        logIn((int)db()->lastInsertId());
        ok(['user' => me()]);

    case 'POST login':
        if (tooMany('login', 10)) fail(429, 'Too many attempts. Try again in 15 minutes.');
        $b = body();
        $st = db()->prepare('SELECT id, password_hash FROM users WHERE email = ?');
        $st->execute([strtolower(trim((string)($b['email'] ?? '')))]);
        $u = $st->fetch();
        if (!$u || !password_verify((string)($b['password'] ?? ''), $u['password_hash'])) { record('login'); usleep(400000); fail(401, 'Wrong email or password'); }
        if (password_needs_rehash($u['password_hash'], PASSWORD_DEFAULT)) db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash((string)$b['password'], PASSWORD_DEFAULT), $u['id']]);
        logIn((int)$u['id']);
        ok(['user' => me()]);

    case 'POST logout':
        $_SESSION = [];
        session_destroy();
        setcookie(session_name(), '', ['expires' => time() - 3600, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
        ok(['ok' => true]);

    case 'POST forgot':
        if (!canMail()) fail(400, 'This site can\'t send email yet. Ask your GM to reset your password.');
        if (tooMany('forgot', 5)) fail(429, 'Too many requests. Try again in 15 minutes.');
        record('forgot');
        $email = strtolower(trim((string)(body()['email'] ?? '')));
        $st = db()->prepare('SELECT id, name FROM users WHERE email = ?');
        $st->execute([$email]);
        if ($u = $st->fetch()) {
            $token = bin2hex(random_bytes(32));
            db()->prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?')->execute([$u['id'], now()]);
            db()->prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)')->execute([hash('sha256', $token), $u['id'], now(3600)]);
            $link = siteUrl() . '/reset.html#token=' . $token;
            $sent = sendMail($email, 'Reset your 2nd Person Gaming password',
                "Hi {$u['name']},\n\nSomeone (hopefully you) asked to reset the password for your 2nd Person Gaming account.\n\nSet a new password here (the link works for one hour):\n$link\n\nIf you didn't ask for this, ignore this email — your password stays the same.\n");
            if (!$sent) fail(500, 'The email could not be sent. Try again later or ask your GM.');
        }
        ok(['ok' => true]);

    case 'POST reset':
        if (tooMany('reset', 20)) fail(429, 'Too many attempts. Try again in 15 minutes.');
        $b = body();
        $token = (string)($b['token'] ?? '');
        $pass = (string)($b['password'] ?? '');
        if (strlen($pass) < 8) fail(400, 'Password must be at least 8 characters');
        if (strlen($pass) > 200) fail(400, 'Password is too long');
        $st = db()->prepare('SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?');
        $st->execute([hash('sha256', $token), now()]);
        $uid = $st->fetchColumn();
        if (!$uid) { record('reset'); fail(400, 'This reset link has expired or was already used. Ask for a new one.'); }
        db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($pass, PASSWORD_DEFAULT), $uid]);
        db()->prepare('DELETE FROM password_resets WHERE user_id = ?')->execute([$uid]);
        logIn((int)$uid);
        ok(['user' => me()]);

    case 'POST account':
        $u = needUser();
        $b = body();
        if (isset($b['name'])) {
            $name = mb_substr(trim((string)$b['name']), 0, 100);
            if ($name === '') fail(400, 'Enter a name');
            db()->prepare('UPDATE users SET name = ? WHERE id = ?')->execute([$name, $u['id']]);
        }
        if (isset($b['password'])) {
            $st = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
            $st->execute([$u['id']]);
            if (!password_verify((string)($b['current'] ?? ''), (string)$st->fetchColumn())) { record('login'); fail(401, 'Your current password is wrong'); }
            if (strlen((string)$b['password']) < 8) fail(400, 'New password must be at least 8 characters');
            db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash((string)$b['password'], PASSWORD_DEFAULT), $u['id']]);
            session_regenerate_id(true);
        }
        ok(['user' => me()]);

    case 'POST delete_account':
        $u = needUser();
        $st = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
        $st->execute([$u['id']]);
        if (!password_verify((string)(body()['password'] ?? ''), (string)$st->fetchColumn())) { record('login'); fail(401, 'Wrong password'); }
        deleteUserData($u['id']);
        $_SESSION = [];
        session_destroy();
        ok(['ok' => true]);

    // Account preferences that follow the player to every device: favorite feats (a list of feat slugs).
    case 'GET prefs':
        $u = needUser();
        $st = db()->prepare('SELECT prefs FROM users WHERE id = ?');
        $st->execute([$u['id']]);
        ok(['prefs' => jsonOut($st->fetchColumn() ?: null, true)]);

    case 'POST prefs':
        $u = needUser();
        $b = body();
        $fav = $b['favFeats'] ?? null;
        if (!is_array($fav)) fail(400, 'Expected a list of favorite feats');
        if (count($fav) > 1000) fail(400, 'Too many favorite feats (1000 at most)');
        $clean = [];
        foreach ($fav as $f) if (is_string($f) && preg_match('/^[a-z0-9][a-z0-9-]{0,99}$/', $f)) $clean[$f] = true;
        $st = db()->prepare('SELECT prefs FROM users WHERE id = ?');
        $st->execute([$u['id']]);
        $prefs = json_decode((string)$st->fetchColumn(), true);
        if (!is_array($prefs)) $prefs = [];
        $prefs['favFeats'] = array_keys($clean);
        db()->prepare('UPDATE users SET prefs = ? WHERE id = ?')->execute([json_encode($prefs, JSON_UNESCAPED_SLASHES), $u['id']]);
        ok(['prefs' => $prefs]);

    case 'GET characters':
        $u = needUser();
        $st = db()->prepare('SELECT id, name, level, class, ancestry, heritage, version, updated_at FROM characters WHERE user_id = ? ORDER BY updated_at DESC');
        $st->execute([$u['id']]);
        ok(['characters' => array_map(fn($c) => ['id' => (string)$c['id'], 'name' => $c['name'], 'level' => (int)$c['level'], 'class' => $c['class'], 'ancestry' => $c['ancestry'], 'heritage' => $c['heritage'], 'version' => (int)$c['version'], 'updated' => iso($c['updated_at'])], $st->fetchAll())]);

    case 'GET character':
        $u = needUser();
        $c = ownChar((int)($_GET['id'] ?? 0), $u['id']);
        ok(['character' => charOut($c) + ['partyGame' => partyGameOf((int)$c['id']), 'partyMoney' => partyMoneyOf((int)$c['id'])]]);

    case 'POST character':
        $u = needUser();
        $b = body();
        if (!isset($b['build']) || !is_array($b['build'])) fail(400, 'Missing build');
        $sum = charSummary($b['build']);
        $build = exactJson('build');
        $state = exactJson('state', new stdClass());
        $id = (int)($b['id'] ?? 0);
        if ($id) {
            $c = ownChar($id, $u['id']);
            // Another device saved since this one loaded the character: ask before overwriting.
            if (isset($b['version']) && empty($b['force']) && (int)$b['version'] !== (int)$c['version']) {
                fail(409, 'This character was changed on another device', ['conflict' => true, 'version' => (int)$c['version'], 'updated' => iso($c['updated_at'])]);
            }
            $ver = (int)$c['version'] + 1;
            // The live sheet state (HP, conditions…) has its own route; only replace it here when it was sent.
            if (array_key_exists('state', $b)) {
                db()->prepare('UPDATE characters SET name=?, level=?, class=?, ancestry=?, heritage=?, build=?, state=?, version=?, updated_at=? WHERE id=? AND user_id=?')
                    ->execute([$sum['name'], $sum['level'], $sum['class'], $sum['ancestry'], $sum['heritage'], $build, $state, $ver, now(), $id, $u['id']]);
            } else {
                db()->prepare('UPDATE characters SET name=?, level=?, class=?, ancestry=?, heritage=?, build=?, version=?, updated_at=? WHERE id=? AND user_id=?')
                    ->execute([$sum['name'], $sum['level'], $sum['class'], $sum['ancestry'], $sum['heritage'], $build, $ver, now(), $id, $u['id']]);
            }
        } else {
            $st = db()->prepare('SELECT COUNT(*) FROM characters WHERE user_id = ?');
            $st->execute([$u['id']]);
            if ((int)$st->fetchColumn() >= 200) fail(400, 'Character limit reached');
            $ver = 1;
            db()->prepare('INSERT INTO characters (user_id, name, level, class, ancestry, heritage, build, state, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
                ->execute([$u['id'], $sum['name'], $sum['level'], $sum['class'], $sum['ancestry'], $sum['heritage'], $build, $state, $ver, now(), now()]);
            $id = (int)db()->lastInsertId();
        }
        ok(['id' => (string)$id, 'version' => $ver, 'updated' => iso(now())]);

    case 'POST character_state':
        $u = needUser();
        $b = body();
        $id = (int)($b['id'] ?? 0);
        ownChar($id, $u['id']);
        db()->prepare('UPDATE characters SET state=?, updated_at=? WHERE id=? AND user_id=?')
            ->execute([exactJson('state', new stdClass()), now(), $id, $u['id']]);
        ok(['ok' => true]);

    case 'POST delete':
        $u = needUser();
        $b = body();
        db()->prepare('DELETE FROM party_members WHERE character_id IN (SELECT id FROM characters WHERE id=? AND user_id=?)')->execute([(int)($b['id'] ?? 0), $u['id']]);
        db()->prepare('DELETE FROM characters WHERE id=? AND user_id=?')->execute([(int)($b['id'] ?? 0), $u['id']]);
        ok(['ok' => true]);

    case 'POST share':
        $u = needUser();
        $b = body();
        $c = ownChar((int)($b['id'] ?? 0), $u['id']);
        $token = !empty($b['on']) ? ($c['share_token'] ?: bin2hex(random_bytes(16))) : null;
        db()->prepare('UPDATE characters SET share_token=? WHERE id=?')->execute([$token, $c['id']]);
        ok(['share_token' => $token]);

    case 'GET shared':
        $t = (string)($_GET['token'] ?? '');
        if (!preg_match('/^[a-f0-9]{32}$/', $t)) fail(404, 'Link not valid');
        $st = db()->prepare('SELECT * FROM characters WHERE share_token = ?');
        $st->execute([$t]);
        $c = $st->fetch();
        if (!$c) fail(404, 'This sheet is no longer shared');
        $out = charOut($c) + ['partyMoney' => partyMoneyOf((int)$c['id'])];
        unset($out['share_token']);
        ok(['character' => $out]);

    // ---------------------------------------------------------------- parties (GM side)
    case 'GET parties':
        $u = needUser();
        $st = db()->prepare('SELECT * FROM parties WHERE owner_id = ? ORDER BY updated_at DESC');
        $st->execute([$u['id']]);
        ok(['parties' => array_map('partyOut', $st->fetchAll())]);

    case 'POST party_create':
        $u = needUser();
        $st = db()->prepare('SELECT COUNT(*) FROM parties WHERE owner_id = ?');
        $st->execute([$u['id']]);
        if ((int)$st->fetchColumn() >= 20) fail(400, 'You can run up to 20 parties');
        $name = mb_substr(trim((string)(body()['name'] ?? '')), 0, 100) ?: 'My party';
        db()->prepare('INSERT INTO parties (owner_id, name, code, locked, created_at, updated_at) VALUES (?,?,?,0,?,?)')->execute([$u['id'], $name, newCode(), now(), now()]);
        ok(['party' => partyOut(ownParty((int)db()->lastInsertId(), $u['id']))]);

    case 'POST party_update':
        $u = needUser();
        $b = body();
        $p = ownParty((int)($b['id'] ?? 0), $u['id']);
        $name = isset($b['name']) ? (mb_substr(trim((string)$b['name']), 0, 100) ?: $p['name']) : $p['name'];
        $locked = isset($b['locked']) ? (int)(bool)$b['locked'] : (int)$p['locked'];
        $code = !empty($b['newCode']) ? newCode() : $p['code'];
        $game = isset($b['game']) && ($b['game'] === '' || in_array($b['game'], GAMES, true)) ? $b['game'] : ($p['game'] ?? '');
        $money = isset($b['money']) && ($b['money'] === '' || in_array($b['money'], MONEY, true)) ? $b['money'] : ($p['money'] ?? '');
        db()->prepare('UPDATE parties SET name=?, locked=?, code=?, game=?, money=?, updated_at=? WHERE id=?')->execute([$name, $locked, $code, $game, $money, now(), $p['id']]);
        ok(['party' => partyOut(ownParty((int)$p['id'], $u['id']))]);

    case 'POST party_delete':
        $u = needUser();
        $p = ownParty((int)(body()['id'] ?? 0), $u['id']);
        worldPurge((int)$p['id']);
        db()->prepare('DELETE FROM party_members WHERE party_id = ?')->execute([$p['id']]);
        db()->prepare('DELETE FROM parties WHERE id = ?')->execute([$p['id']]);
        ok(['ok' => true]);

    case 'GET party':
        // The GM's live view: every member's build and sheet state. With since=…, only sheets changed since then.
        $u = needUser();
        $p = ownParty((int)($_GET['id'] ?? 0), $u['id']);
        $since = (string)($_GET['since'] ?? '');
        $q = 'SELECT c.*, u.name AS player FROM party_members m JOIN characters c ON c.id = m.character_id JOIN users u ON u.id = c.user_id WHERE m.party_id = ?';
        $args = [$p['id']];
        $ids = db()->prepare('SELECT character_id FROM party_members WHERE party_id = ? ORDER BY joined_at');
        $ids->execute([$p['id']]);
        if (preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/', $since)) { $t = str_replace(['T', 'Z'], [' ', ''], $since); $q .= ' AND (c.updated_at >= ? OR m.joined_at >= ?)'; $args[] = $t; $args[] = $t; }
        $st = db()->prepare($q . ' ORDER BY m.joined_at');
        $st->execute($args);
        $members = array_map(function ($c) { $o = charOut($c); unset($o['share_token']); $o['player'] = $c['player']; return $o; }, $st->fetchAll());
        ok(['party' => partyOut($p), 'ids' => array_map(fn($x) => (string)$x, $ids->fetchAll(PDO::FETCH_COLUMN)), 'members' => $members, 'now' => iso(now())]);

    case 'POST party_remove':
        $u = needUser();
        $b = body();
        $p = ownParty((int)($b['id'] ?? 0), $u['id']);
        db()->prepare('DELETE FROM party_members WHERE party_id = ? AND character_id = ?')->execute([$p['id'], (int)($b['character_id'] ?? 0)]);
        ok(['ok' => true]);

    // ---------------------------------------------------------------- gifts: money, items and messages from the GM
    case 'POST gift_send':
        $u = needUser();
        $b = body();
        $p = ownParty((int)($b['party'] ?? 0), $u['id']);
        $cp = $b['cp'] ?? 0;
        if (!is_int($cp) || $cp < 0 || $cp > 100_000_000_000) fail(400, 'That amount of money doesn’t work');
        $items = [];
        foreach (is_array($b['items'] ?? null) ? array_slice($b['items'], 0, 20) : [] as $i) {
            if (!is_array($i) || !is_string($i['ref'] ?? null) || !preg_match('/^@equipment\/[a-z0-9][a-z0-9-]{0,120}$/', $i['ref'])) fail(400, 'One of the items isn’t known');
            $items[] = ['ref' => $i['ref'], 'qty' => max(1, min(999, (int)($i['qty'] ?? 1)))];
        }
        $from = mb_substr(trim(preg_replace('/\s+/u', ' ', is_string($b['from'] ?? null) ? $b['from'] : '')), 0, 80);
        $note = mb_substr(trim(is_string($b['note'] ?? null) ? $b['note'] : ''), 0, 500);
        if (!$cp && !$items && $note === '') fail(400, 'Add money, an item or a message');
        $st = db()->prepare('SELECT character_id FROM party_members WHERE party_id = ?');
        $st->execute([$p['id']]);
        $in = array_map('intval', $st->fetchAll(PDO::FETCH_COLUMN));
        $to = array_values(array_unique(array_map('intval', is_array($b['to'] ?? null) ? $b['to'] : [])));
        if (!$to || array_diff($to, $in)) fail(400, 'Choose characters from this party');
        $st = db()->prepare('SELECT COUNT(*) FROM gifts WHERE party_id = ? AND taken_at IS NULL');
        $st->execute([$p['id']]);
        if ((int)$st->fetchColumn() + count($to) > 300) fail(400, 'Too much is still waiting to be received');
        db()->prepare('DELETE FROM gifts WHERE party_id = ? AND taken_at < ?')->execute([$p['id'], now(-86400 * 60)]);
        db()->beginTransaction();
        $st = db()->prepare('INSERT INTO gifts (party_id, character_id, cp, items, sender, note, created_at) VALUES (?,?,?,?,?,?,?)');
        foreach ($to as $c) $st->execute([$p['id'], $c, $cp, json_encode($items, JSON_UNESCAPED_SLASHES), $from, $note, now()]);
        db()->commit();
        ok(['ok' => true, 'sent' => count($to)]);

    case 'GET party_gifts':
        $u = needUser();
        $p = ownParty((int)($_GET['id'] ?? 0), $u['id']);
        $st = db()->prepare('SELECT g.*, c.name AS cname FROM gifts g JOIN characters c ON c.id = g.character_id WHERE g.party_id = ? ORDER BY g.id DESC LIMIT 30');
        $st->execute([$p['id']]);
        ok(['gifts' => array_map(fn($g) => giftOut($g) + ['name' => $g['cname'], 'got' => $g['taken_at'] !== null], $st->fetchAll())]);

    case 'POST gift_cancel':
        $u = needUser();
        $b = body();
        $p = ownParty((int)($b['party'] ?? 0), $u['id']);
        $st = db()->prepare('DELETE FROM gifts WHERE id = ? AND party_id = ? AND taken_at IS NULL');
        $st->execute([(int)($b['id'] ?? 0), $p['id']]);
        if (!$st->rowCount()) fail(409, 'Too late: it was already received');
        ok(['ok' => true]);

    case 'GET gifts':
        // The player's sheet: what is waiting for this character.
        $u = needUser();
        $c = ownChar((int)($_GET['id'] ?? 0), $u['id']);
        $st = db()->prepare('SELECT * FROM gifts WHERE character_id = ? AND taken_at IS NULL ORDER BY id LIMIT 40');
        $st->execute([$c['id']]);
        ok(['gifts' => array_map('giftOut', $st->fetchAll())]);

    case 'POST gift_ack':
        $u = needUser();
        $b = body();
        $c = ownChar((int)($b['character_id'] ?? 0), $u['id']);
        $st = db()->prepare('UPDATE gifts SET taken_at = ? WHERE id = ? AND character_id = ? AND taken_at IS NULL');
        foreach (array_slice(is_array($b['ids'] ?? null) ? $b['ids'] : [], 0, 40) as $id) $st->execute([now(), (int)$id, $c['id']]);
        ok(['ok' => true]);

    // ---------------------------------------------------------------- parties (player side)
    case 'POST party_join':
        $u = needUser();
        if (tooMany('join', 30)) fail(429, 'Too many tries. Wait a few minutes.');
        $b = body();
        $c = ownChar((int)($b['character_id'] ?? 0), $u['id']);
        $st = db()->prepare('SELECT * FROM parties WHERE code = ?');
        $st->execute([cleanCode((string)($b['code'] ?? ''))]);
        $p = $st->fetch();
        if (!$p) { record('join'); fail(404, 'No party has that code. Check it with your GM.'); }
        if ($p['locked']) fail(403, 'This party is locked. Ask your GM to unlock it.');
        $st = db()->prepare('SELECT 1 FROM party_members WHERE party_id = ? AND character_id = ?');
        $st->execute([$p['id'], $c['id']]);
        if (!$st->fetchColumn()) db()->prepare('INSERT INTO party_members (party_id, character_id, joined_at) VALUES (?,?,?)')->execute([$p['id'], $c['id'], now()]);
        db()->prepare('UPDATE parties SET updated_at=? WHERE id=?')->execute([now(), $p['id']]);
        ok(['party' => ['id' => (string)$p['id'], 'name' => $p['name'], 'game' => (string)($p['game'] ?? '')]]);

    case 'POST party_leave':
        $u = needUser();
        $b = body();
        $c = ownChar((int)($b['character_id'] ?? 0), $u['id']);
        db()->prepare('DELETE FROM party_members WHERE party_id = ? AND character_id = ?')->execute([(int)($b['party_id'] ?? 0), $c['id']]);
        ok(['ok' => true]);

    case 'GET party_peek':
        // What a join code leads to, so the player sees the party's name before joining.
        $u = needUser();
        if (tooMany('join', 30)) fail(429, 'Too many tries. Wait a few minutes.');
        $st = db()->prepare('SELECT p.name, p.locked, p.game, u.name AS gm FROM parties p JOIN users u ON u.id = p.owner_id WHERE p.code = ?');
        $st->execute([cleanCode((string)($_GET['code'] ?? ''))]);
        $p = $st->fetch();
        if (!$p) { record('join'); fail(404, 'No party has that code. Check it with your GM.'); }
        ok(['party' => ['name' => $p['name'], 'gm' => $p['gm'], 'locked' => (bool)$p['locked'], 'game' => (string)($p['game'] ?? '')]]);

    case 'GET character_parties':
        $u = needUser();
        $c = ownChar((int)($_GET['id'] ?? 0), $u['id']);
        $st = db()->prepare('SELECT p.id, p.name, p.game, u.name AS gm FROM party_members m JOIN parties p ON p.id = m.party_id JOIN users u ON u.id = p.owner_id WHERE m.character_id = ? ORDER BY m.joined_at');
        $st->execute([$c['id']]);
        ok(['parties' => array_map(fn($p) => ['id' => (string)$p['id'], 'name' => $p['name'], 'gm' => $p['gm'], 'game' => (string)($p['game'] ?? '')], $st->fetchAll())]);

    // ---------------------------------------------------------------- saved encounters (GM screen)
    // The browser makes the id, so an encounter made offline keeps it when it syncs.
    case 'GET encounters':
        $u = needUser();
        $st = db()->prepare('SELECT id, name, summary, version, updated_at FROM encounters WHERE user_id = ? ORDER BY updated_at DESC');
        $st->execute([$u['id']]);
        ok(['encounters' => array_map(fn($e) => ['id' => $e['id'], 'name' => $e['name'], 'summary' => $e['summary'], 'version' => (int)$e['version'], 'updated' => iso($e['updated_at'])], $st->fetchAll())]);

    case 'GET encounter':
        $u = needUser();
        $e = ownEncounter((string)($_GET['id'] ?? ''), $u['id']);
        if (!$e) fail(404, 'Encounter not found');
        ok(['encounter' => encOut($e)]);

    case 'POST encounter_save':
        $u = needUser();
        $b = body();
        $id = (string)($b['id'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{6,40}$/', $id)) fail(400, 'Bad encounter id');
        $data = exactJson('data');
        if (!is_array($b['data'] ?? null) || strlen($data) > 400000) fail(400, 'Encounter is missing or too big');
        $name = mb_substr(trim((string)($b['name'] ?? '')), 0, 120) ?: 'Encounter';
        $summary = mb_substr(trim((string)($b['summary'] ?? '')), 0, 255);
        $old = ownEncounter($id, $u['id']);
        if ($old) {
            db()->prepare('UPDATE encounters SET name=?, summary=?, data=?, version=version+1, updated_at=? WHERE user_id=? AND id=?')->execute([$name, $summary, $data, now(), $u['id'], $id]);
        } else {
            $st = db()->prepare('SELECT COUNT(*) FROM encounters WHERE user_id = ?');
            $st->execute([$u['id']]);
            if ((int)$st->fetchColumn() >= 500) fail(400, 'You can keep up to 500 encounters; delete a few old ones');
            db()->prepare('INSERT INTO encounters (user_id, id, name, summary, data, version, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)')->execute([$u['id'], $id, $name, $summary, $data, now(), now()]);
        }
        $e = ownEncounter($id, $u['id']);
        ok(['id' => $id, 'version' => (int)$e['version'], 'updated' => iso($e['updated_at'])]);

    case 'POST encounter_delete':
        $u = needUser();
        db()->prepare('DELETE FROM encounters WHERE user_id = ? AND id = ?')->execute([$u['id'], (string)(body()['id'] ?? '')]);
        ok(['ok' => true]);

    // ---------------------------------------------------------------- homebrew (the GM's own creatures)
    case 'GET homebrew':
        $u = needUser();
        $st = db()->prepare('SELECT id, kind, name, data, version, updated_at FROM homebrew WHERE user_id = ? ORDER BY name');
        $st->execute([$u['id']]);
        ok(['items' => array_map(fn($h) => ['id' => $h['id'], 'kind' => $h['kind'], 'name' => $h['name'], 'version' => (int)$h['version'], 'updated' => iso($h['updated_at']), 'data' => jsonOut($h['data'])], $st->fetchAll())]);

    case 'POST homebrew_save':
        $u = needUser();
        $b = body();
        $id = (string)($b['id'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{6,40}$/', $id)) fail(400, 'Bad id');
        $kind = in_array($b['kind'] ?? '', ['creature'], true) ? $b['kind'] : 'creature';
        $data = exactJson('data');
        if (!is_array($b['data'] ?? null) || strlen($data) > 200000) fail(400, 'Missing or too big');
        $name = mb_substr(trim((string)($b['name'] ?? '')), 0, 120) ?: 'Unnamed';
        $st = db()->prepare('SELECT version FROM homebrew WHERE user_id = ? AND id = ?');
        $st->execute([$u['id'], $id]);
        if ($st->fetchColumn() !== false) {
            db()->prepare('UPDATE homebrew SET kind=?, name=?, data=?, version=version+1, updated_at=? WHERE user_id=? AND id=?')->execute([$kind, $name, $data, now(), $u['id'], $id]);
        } else {
            $st = db()->prepare('SELECT COUNT(*) FROM homebrew WHERE user_id = ?');
            $st->execute([$u['id']]);
            if ((int)$st->fetchColumn() >= 1000) fail(400, 'You can keep up to 1000 homebrew creatures');
            db()->prepare('INSERT INTO homebrew (user_id, id, kind, name, data, version, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)')->execute([$u['id'], $id, $kind, $name, $data, now(), now()]);
        }
        $st = db()->prepare('SELECT version, updated_at FROM homebrew WHERE user_id = ? AND id = ?');
        $st->execute([$u['id'], $id]);
        $h = $st->fetch();
        ok(['id' => $id, 'version' => (int)$h['version'], 'updated' => iso($h['updated_at'])]);

    case 'POST homebrew_delete':
        $u = needUser();
        db()->prepare('DELETE FROM homebrew WHERE user_id = ? AND id = ?')->execute([$u['id'], (string)(body()['id'] ?? '')]);
        ok(['ok' => true]);

    // ---------------------------------------------------------------- World
    case 'GET world_parties':
        $u = needUser();
        $out = [];
        $st = db()->prepare('SELECT p.id, p.name FROM parties p WHERE p.owner_id = ? ORDER BY p.updated_at DESC');
        $st->execute([$u['id']]);
        foreach ($st->fetchAll() as $p) $out[] = ['id' => (string)$p['id'], 'name' => $p['name'], 'gm' => $u['name'], 'role' => 'gm', 'characters' => []];
        $st = db()->prepare('SELECT p.id, p.name, g.name AS gm, c.name AS ch FROM party_members m JOIN characters c ON c.id = m.character_id JOIN parties p ON p.id = m.party_id JOIN users g ON g.id = p.owner_id WHERE c.user_id = ? AND p.owner_id <> ? ORDER BY m.joined_at');
        $st->execute([$u['id'], $u['id']]);
        $byId = [];
        foreach ($st->fetchAll() as $r) {
            $k = (string)$r['id'];
            if (!isset($byId[$k])) $byId[$k] = ['id' => $k, 'name' => $r['name'], 'gm' => $r['gm'], 'role' => 'player', 'characters' => []];
            $byId[$k]['characters'][] = $r['ch'];
        }
        ok(['parties' => array_merge($out, array_values($byId))]);

    case 'GET world':
        $u = needUser();
        [$p, $gm] = worldAccess((int)($_GET['party'] ?? 0), $u['id']);
        $see = $gm ? '' : ' AND (visible = 1 OR author_id = ?)';
        $args = $gm ? [$p['id']] : [$p['id'], $u['id']];
        $ids = db()->prepare("SELECT id FROM world_pages WHERE party_id = ?$see");
        $ids->execute($args);
        $since = (string)($_GET['since'] ?? '');
        $q = "SELECT * FROM world_pages WHERE party_id = ?$see";
        if (preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/', $since)) { $q .= ' AND updated_at >= ?'; $args[] = str_replace(['T', 'Z'], [' ', ''], $since); }
        $st = db()->prepare($q . ' ORDER BY updated_at DESC');
        $st->execute($args);
        $pages = array_map(fn($w) => worldPageOut($w, $gm), $st->fetchAll());
        // Who wrote what: the GM, or a player's character names in this party.
        $people = [(string)$p['owner_id'] => ['name' => 'GM', 'gm' => true]];
        $st = db()->prepare('SELECT c.user_id, c.name, u.name AS player FROM party_members m JOIN characters c ON c.id = m.character_id JOIN users u ON u.id = c.user_id WHERE m.party_id = ? ORDER BY m.joined_at');
        $st->execute([$p['id']]);
        foreach ($st->fetchAll() as $r) {
            $k = (string)$r['user_id'];
            if ($k === (string)$p['owner_id']) continue;
            if (!isset($people[$k])) $people[$k] = ['name' => $r['name'], 'player' => $r['player']];
            else $people[$k]['name'] .= ', ' . $r['name'];
        }
        $gmName = db()->prepare('SELECT name FROM users WHERE id = ?');
        $gmName->execute([$p['owner_id']]);
        $out = ['party' => ['id' => (string)$p['id'], 'name' => $p['name'], 'gm' => (string)$gmName->fetchColumn(), 'isGm' => $gm, 'money' => in_array($p['money'] ?? '', MONEY, true) ? $p['money'] : ''], 'me' => (string)$u['id'],
            'people' => $people, 'ids' => array_map('strval', $ids->fetchAll(PDO::FETCH_COLUMN)), 'pages' => $pages, 'now' => iso(now())];
        // Something waiting for one of your characters: the World page points you to the sheet, which takes it.
        $st = db()->prepare('SELECT MAX(g.id) AS gid, c.id, c.name FROM gifts g JOIN characters c ON c.id = g.character_id WHERE g.party_id = ? AND c.user_id = ? AND g.taken_at IS NULL GROUP BY c.id, c.name');
        $st->execute([$p['id'], $u['id']]);
        $out['waiting'] = array_map(fn($g) => ['gift' => (string)$g['gid'], 'id' => (string)$g['id'], 'name' => $g['name']], $st->fetchAll());
        if ($gm) {
            $st = db()->prepare('SELECT COALESCE(SUM(bytes), 0) FROM world_files WHERE party_id = ?');
            $st->execute([$p['id']]);
            $out['usage'] = ['bytes' => (int)$st->fetchColumn(), 'limit' => WORLD_QUOTA];
        }
        ok($out);

    case 'POST world_save':
        $u = needUser();
        $b = body();
        [$p, $gm] = worldAccess((int)($b['party'] ?? 0), $u['id']);
        $id = (string)($b['id'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{6,40}$/', $id)) fail(400, 'Bad page id');
        $title = mb_substr(trim((string)($b['title'] ?? '')), 0, 150) ?: 'Untitled';
        $cat = in_array($b['category'] ?? '', WORLD_CATS, true) ? $b['category'] : 'note';
        if ($cat === 'map' && !$gm) $cat = 'note'; // maps are the GM's
        $text = (string)($b['body'] ?? '');
        if (strlen($text) > 200000) fail(400, 'This page is too long (200 000 characters at most)');
        $old = worldPage((int)$p['id'], $id);
        // Pictures and documents: only when sent (older pages of the app don't), and players keep what the GM hid from them.
        $media = null;
        if (isset($b['media']) && is_array($b['media'])) {
            $media = worldMediaIn($b['media'], (int)$p['id'], $id, $gm);
            $areas = $old ? worldAreasIn($gm ? ($b['media']['areas'] ?? null) : null, worldMedia($old['media'] ?? null)['areas'] ?? null) : null;
            if ($areas) $media['areas'] = $areas;
            // Its folder: kept when an older copy of the app doesn't send one.
            $grp = array_key_exists('grp', $b['media']) ? mb_substr(trim(preg_replace('/\s+/u', ' ', is_string($b['media']['grp']) ? $b['media']['grp'] : '')), 0, 80) : ($old ? worldMedia($old['media'] ?? null)['grp'] ?? '' : '');
            if ($grp !== '') $media['grp'] = $grp;
            if (!$gm && $old) {
                $was = worldMedia($old['media'] ?? null);
                foreach (['pics', 'docs'] as $k) foreach ($was[$k] as $x) if (!empty($x['hide'])) $media[$k][] = $x;
                // Only the GM places pins.
                if (!empty($was['pins'])) $media['pins'] = $was['pins'];
                if (!empty($was['main'])) $media['main'] = true;
            }
        }
        if ($old) {
            if (!$gm && (int)$old['author_id'] !== $u['id']) fail(403, 'Only the GM and whoever wrote this page can change it');
            if (isset($b['version']) && (int)$b['version'] !== (int)$old['version']) fail(409, 'Someone changed this page while you were editing it', ['conflict' => true, 'page' => worldPageOut($old, $gm)]);
            $secret = $gm && isset($b['secret']) ? mb_substr((string)$b['secret'], 0, 100000) : $old['secret'];
            $visible = isset($b['visible']) ? (int)(bool)$b['visible'] : (int)$old['visible'];
            $mediaJson = $media !== null ? json_encode($media, JSON_UNESCAPED_UNICODE) : $old['media'];
            db()->prepare('UPDATE world_pages SET title=?, category=?, body=?, secret=?, visible=?, media=?, version=version+1, updated_at=? WHERE party_id=? AND id=?')
                ->execute([$title, $cat, $text, $secret, $visible, $mediaJson, now(), $p['id'], $id]);
        } else {
            $st = db()->prepare('SELECT COUNT(*) FROM world_pages WHERE party_id = ?');
            $st->execute([$p['id']]);
            if ((int)$st->fetchColumn() >= 3000) fail(400, 'This World is full (3000 pages)');
            $secret = $gm ? mb_substr((string)($b['secret'] ?? ''), 0, 100000) : '';
            // The GM's pages start hidden; players' pages start shared with the party.
            $visible = isset($b['visible']) ? (int)(bool)$b['visible'] : ($gm ? 0 : 1);
            db()->prepare('INSERT INTO world_pages (party_id, id, author_id, category, title, body, secret, visible, media, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)')
                ->execute([$p['id'], $id, $u['id'], $cat, $title, $text, $secret, $visible, $media !== null ? json_encode($media, JSON_UNESCAPED_UNICODE) : null, now(), now()]);
        }
        if ($media !== null && !empty($media['main'])) {
            // One main map per party: the others stop being it.
            $st = db()->prepare("SELECT id, media FROM world_pages WHERE party_id = ? AND id <> ? AND category = 'map'");
            $st->execute([$p['id'], $id]);
            foreach ($st->fetchAll() as $o) {
                $om = $o['media'] ? json_decode($o['media'], true) : null;
                if (!is_array($om) || empty($om['main'])) continue;
                unset($om['main']);
                db()->prepare('UPDATE world_pages SET media = ?, version = version + 1, updated_at = ? WHERE party_id = ? AND id = ?')
                    ->execute([json_encode($om, JSON_UNESCAPED_UNICODE), now(), $p['id'], $o['id']]);
            }
        }
        $w = worldPage((int)$p['id'], $id);
        worldDropFiles((int)$p['id'], $id, $w['body'] . "\n" . $w['secret'] . "\n" . implode(' ', worldMediaIds(worldMedia($w['media'] ?? null))));
        ok(['page' => worldPageOut($w, $gm)]);

    case 'POST world_delete':
        $u = needUser();
        $b = body();
        [$p, $gm] = worldAccess((int)($b['party'] ?? 0), $u['id']);
        $w = worldPage((int)$p['id'], (string)($b['id'] ?? ''));
        if (!$w) ok(['ok' => true]);
        if (!$gm && (int)$w['author_id'] !== $u['id']) fail(403, 'Only the GM and whoever wrote this page can delete it');
        worldDropFiles((int)$p['id'], $w['id']);
        db()->prepare('DELETE FROM world_pages WHERE party_id = ? AND id = ?')->execute([$p['id'], $w['id']]);
        ok(['ok' => true]);

    case 'POST world_upload':
        $u = needUser();
        $b = body();
        [$p, $gm] = worldAccess((int)($b['party'] ?? 0), $u['id']);
        $pageId = (string)($b['page'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{6,40}$/', $pageId)) fail(400, 'Bad page id');
        $w = worldPage((int)$p['id'], $pageId);
        if ($w && !$gm && (int)$w['author_id'] !== $u['id']) fail(403, 'Only the GM and whoever wrote this page can add pictures to it');
        $used = function () use ($p): int {
            $st = db()->prepare('SELECT COALESCE(SUM(bytes), 0) FROM world_files WHERE party_id = ?');
            $st->execute([$p['id']]);
            return (int)$st->fetchColumn();
        };
        $full = 'This World is out of space (' . round(WORLD_QUOTA / 1048576) . ' MB). Delete pictures or documents you no longer need.';
        $kind = (string)($b['kind'] ?? '');
        if ($kind === 'pdf' || $kind === 'map') {
            // A PDF or a map picture arrives in pieces, each appended to a temporary file of yours; the last one checks it and keeps it.
            $isMap = $kind === 'map';
            $max = $isMap ? WORLD_MAP_MAX : WORLD_PDF_MAX;
            $size = (int)($b['size'] ?? 0);
            $at = (int)($b['at'] ?? -1);
            $token = (string)($b['upload'] ?? '');
            if (!preg_match('/^[a-f0-9]{16,32}$/', $token) || $at < 0 || $size < 1) fail(400, 'Bad upload');
            if ($size > $max) fail(400, ($isMap ? 'That map picture' : 'That PDF') . ' is too big (' . round($max / 1048576) . ' MB at most)');
            $piece = base64_decode((string)($b['data'] ?? ''), true);
            if ($piece === false || $piece === '' || strlen($piece) > 1572864) fail(400, 'That part of the file did not arrive whole. Try again.');
            $dir = worldDir((int)$p['id']);
            $tmp = "$dir/up_{$u['id']}_$token.part";
            if ($at === 0) {
                if ($used() + $size > WORLD_QUOTA) fail(400, $full);
                if ($isMap ? substr($piece, 0, 3) !== "\xFF\xD8\xFF" : !str_contains(substr($piece, 0, 1024), '%PDF-')) fail(400, $isMap ? 'That file is not a JPEG picture' : 'That file is not a PDF');
                foreach (glob("$dir/up_*.part") ?: [] as $old) if (@filemtime($old) < time() - 86400) @unlink($old);
                worldSweep((int)$p['id']);
                if (file_put_contents($tmp, '') === false) fail(500, 'Could not save the file');
            }
            clearstatcache(true, $tmp);
            if (!is_file($tmp)) fail(400, 'This upload ran out of time. Start it again.');
            $have = filesize($tmp);
            if ($at > $have) fail(400, 'A part of the PDF went missing. Start it again.');
            if ($at + strlen($piece) > $size) fail(400, 'Bad upload');
            // Sending a part again (after a dropped connection) replaces it instead of adding it twice.
            $fh = fopen($tmp, 'c+');
            if (!$fh) fail(500, 'Could not save the file');
            ftruncate($fh, $at); fseek($fh, $at); fwrite($fh, $piece); fclose($fh);
            clearstatcache(true, $tmp);
            $have = filesize($tmp);
            if ($have < $size) ok(['got' => $have]);
            $iw = $ih = 0;
            if ($isMap) {
                $info = @getimagesize($tmp);
                if (!$info || $info[2] !== IMAGETYPE_JPEG || $info[0] < 1 || $info[1] < 1 || $info[0] > 8192 || $info[1] > 8192 || $info[0] * $info[1] > 40000000) {
                    @unlink($tmp); fail(400, 'That map picture is damaged or too large (8192 pixels on a side at most)');
                }
                [$iw, $ih] = [(int)$info[0], (int)$info[1]];
            } else {
                $fh = fopen($tmp, 'rb'); fseek($fh, max(0, $size - 4096)); $tail = (string)fread($fh, 4096); fclose($fh);
                if (!str_contains($tail, '%%EOF')) { @unlink($tmp); fail(400, 'That PDF is incomplete or damaged'); }
            }
            if ($used() + $size > WORLD_QUOTA) { @unlink($tmp); fail(400, $full); }
            $name = mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', (string)($b['name'] ?? ''))), 0, 150) ?: 'Document';
            $fid = bin2hex(random_bytes(12));
            $f = ['id' => $fid, 'kind' => $isMap ? 'img' : 'pdf'];
            if (!@rename($tmp, worldFilePath((int)$p['id'], $f))) { @unlink($tmp); fail(500, 'Could not save the file'); }
            db()->prepare('INSERT INTO world_files (id, party_id, page_id, uploader_id, bytes, width, height, kind, name, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
                ->execute([$fid, $p['id'], $pageId, $u['id'], $size, $iw, $ih, $f['kind'], $isMap ? '' : $name, now()]);
            ok(['id' => $fid, 'bytes' => $size, 'got' => $size, 'w' => $iw, 'h' => $ih]);
        }
        $bin = base64_decode((string)($b['data'] ?? ''), true);
        if ($bin === false || strlen($bin) < 100) fail(400, 'That picture did not arrive whole. Try again.');
        if (strlen($bin) > 3 * 1024 * 1024) fail(400, 'That picture is too big');
        $info = @getimagesizefromstring($bin);
        if (!$info || $info[2] !== IMAGETYPE_JPEG || $info[0] > 4096 || $info[1] > 4096) fail(400, 'Only pictures can be added');
        // Saved again from scratch when the server can, so only the picture itself is kept.
        if (function_exists('imagecreatefromstring') && ($im = @imagecreatefromstring($bin))) {
            ob_start(); imagejpeg($im, null, 86); $re = ob_get_clean(); imagedestroy($im);
            if (is_string($re) && strlen($re) > 100) $bin = $re;
        }
        if (random_int(1, 10) === 1) worldSweep((int)$p['id']);
        if ($used() + strlen($bin) > WORLD_QUOTA) fail(400, $full);
        $fid = bin2hex(random_bytes(12));
        if (file_put_contents(worldDir((int)$p['id']) . "/$fid.jpg", $bin) === false) fail(500, 'Could not save the picture');
        db()->prepare('INSERT INTO world_files (id, party_id, page_id, uploader_id, bytes, width, height, created_at) VALUES (?,?,?,?,?,?,?,?)')
            ->execute([$fid, $p['id'], $pageId, $u['id'], strlen($bin), (int)$info[0], (int)$info[1], now()]);
        ok(['id' => $fid, 'w' => (int)$info[0], 'h' => (int)$info[1], 'bytes' => strlen($bin)]);

    case 'GET world_file':
        $u = needUser();
        $fid = (string)($_GET['id'] ?? '');
        if (!preg_match('/^[a-f0-9]{24}$/', $fid)) fail(404, 'Not found');
        $st = db()->prepare('SELECT * FROM world_files WHERE id = ?');
        $st->execute([$fid]);
        $f = $st->fetch();
        if (!$f) fail(404, 'Not found');
        [$p, $gm] = worldAccess((int)$f['party_id'], $u['id']);
        if (!$gm && (int)$f['uploader_id'] !== $u['id']) {
            // Players: only files shown on a page they can see: in its text, or among its pictures and documents
            // (never ones in the GM's notes, or ones the GM hid).
            $w = worldPage((int)$p['id'], $f['page_id']);
            if (!$w || (!(int)$w['visible'] && (int)$w['author_id'] !== $u['id'])
                || (!str_contains($w['body'], 'img:' . $fid) && !in_array($fid, worldMediaIds(worldMediaFor(worldMedia($w['media'] ?? null), false)), true))) fail(404, 'Not found');
        }
        $path = worldFilePath((int)$p['id'], $f);
        if (!is_file($path)) fail(404, 'Not found');
        if (($f['kind'] ?? 'img') === 'pdf') {
            $fn = preg_replace('/[^A-Za-z0-9 ._()-]+/', '', (string)$f['name']) ?: 'document';
            header('Content-Type: application/pdf');
            header('Content-Disposition: ' . (!empty($_GET['dl']) ? 'attachment' : 'inline') . '; filename="' . $fn . '.pdf"; filename*=UTF-8\'\'' . rawurlencode($f['name'] ?: 'document') . '.pdf');
        } elseif (($f['kind'] ?? 'img') === 'areas') header('Content-Type: application/json; charset=utf-8');
        else header('Content-Type: image/jpeg');
        header('Cache-Control: private, max-age=31536000, immutable');
        header("Content-Security-Policy: default-src 'none'; sandbox");
        header('Content-Length: ' . filesize($path));
        readfile($path);
        exit;

    // ---------------------------------------------------------------- admin
    case 'GET admin_overview':
        needAdmin();
        $n = fn(string $q, array $a = []) => (function () use ($q, $a) { $st = db()->prepare($q); $st->execute($a); return (int)$st->fetchColumn(); })();
        ok(['stats' => [
            'users' => $n('SELECT COUNT(*) FROM users'),
            'new7' => $n('SELECT COUNT(*) FROM users WHERE created_at > ?', [now(-7 * 86400)]),
            'new30' => $n('SELECT COUNT(*) FROM users WHERE created_at > ?', [now(-30 * 86400)]),
            'active7' => $n('SELECT COUNT(*) FROM users WHERE last_seen_at > ?', [now(-7 * 86400)]),
            'active30' => $n('SELECT COUNT(*) FROM users WHERE last_seen_at > ?', [now(-30 * 86400)]),
            'characters' => $n('SELECT COUNT(*) FROM characters'),
            'parties' => $n('SELECT COUNT(*) FROM parties'),
            'members' => $n('SELECT COUNT(*) FROM party_members'),
            'pages' => $n('SELECT COUNT(*) FROM world_pages'),
            'pictures' => $n('SELECT COUNT(*) FROM world_files'),
            'pictureBytes' => $n('SELECT COALESCE(SUM(bytes), 0) FROM world_files'),
            'encounters' => $n('SELECT COUNT(*) FROM encounters'),
            'homebrew' => $n('SELECT COUNT(*) FROM homebrew'),
        ], 'signups' => ['mode' => signupMode(), 'invite' => inviteCode(), 'fromConfig' => meta('signups') === null], 'mail' => canMail(), 'now' => iso(now())]);

    case 'GET admin_users':
        $me = needAdmin();
        $st = db()->query('SELECT u.id, u.name, u.email, u.is_admin, u.created_at, u.last_seen_at,
            (SELECT COUNT(*) FROM characters c WHERE c.user_id = u.id) AS chars,
            (SELECT COUNT(*) FROM parties p WHERE p.owner_id = u.id) AS gm,
            (SELECT COUNT(DISTINCT m.party_id) FROM party_members m JOIN characters c ON c.id = m.character_id WHERE c.user_id = u.id) AS plays
            FROM users u ORDER BY u.created_at DESC');
        ok(['users' => array_map(fn($u) => ['id' => (string)$u['id'], 'name' => $u['name'], 'email' => $u['email'], 'admin' => isAdminRow($u), 'adminByConfig' => isAdminRow($u) && empty($u['is_admin']),
            'joined' => iso($u['created_at']), 'seen' => $u['last_seen_at'] ? iso($u['last_seen_at']) : null, 'characters' => (int)$u['chars'], 'gm' => (int)$u['gm'], 'plays' => (int)$u['plays'], 'you' => (int)$u['id'] === $me['id']], $st->fetchAll())]);

    case 'GET admin_user':
        needAdmin();
        $id = (int)($_GET['id'] ?? 0);
        $st = db()->prepare('SELECT id, name, email FROM users WHERE id = ?');
        $st->execute([$id]);
        if (!$st->fetch()) fail(404, 'No such account');
        $st = db()->prepare('SELECT id, name, level, class, ancestry, heritage, updated_at FROM characters WHERE user_id = ? ORDER BY updated_at DESC');
        $st->execute([$id]);
        $chars = array_map(fn($c) => ['id' => (string)$c['id'], 'name' => $c['name'], 'level' => (int)$c['level'], 'class' => $c['class'], 'ancestry' => $c['ancestry'], 'heritage' => $c['heritage'], 'updated' => iso($c['updated_at'])], $st->fetchAll());
        $st = db()->prepare('SELECT p.id, p.name, p.code, (SELECT COUNT(*) FROM party_members m WHERE m.party_id = p.id) AS members FROM parties p WHERE p.owner_id = ? ORDER BY p.updated_at DESC');
        $st->execute([$id]);
        $gm = array_map(fn($p) => ['id' => (string)$p['id'], 'name' => $p['name'], 'code' => $p['code'], 'members' => (int)$p['members']], $st->fetchAll());
        $st = db()->prepare('SELECT p.id, p.name, g.name AS gm, c.name AS ch FROM party_members m JOIN characters c ON c.id = m.character_id JOIN parties p ON p.id = m.party_id JOIN users g ON g.id = p.owner_id WHERE c.user_id = ? ORDER BY m.joined_at');
        $st->execute([$id]);
        $plays = array_map(fn($p) => ['id' => (string)$p['id'], 'name' => $p['name'], 'gm' => $p['gm'], 'character' => $p['ch']], $st->fetchAll());
        ok(['characters' => $chars, 'gm' => $gm, 'plays' => $plays]);

    case 'GET admin_parties':
        needAdmin();
        $st = db()->query('SELECT p.id, p.name, p.code, p.locked, p.created_at, p.updated_at, u.name AS gm, u.email AS gm_email,
            (SELECT COUNT(*) FROM world_pages w WHERE w.party_id = p.id) AS pages,
            (SELECT COALESCE(SUM(f.bytes), 0) FROM world_files f WHERE f.party_id = p.id) AS bytes
            FROM parties p JOIN users u ON u.id = p.owner_id ORDER BY p.updated_at DESC');
        $parties = $st->fetchAll();
        $mem = db()->query('SELECT m.party_id, c.name AS ch, c.level, c.class, u.name AS player FROM party_members m JOIN characters c ON c.id = m.character_id JOIN users u ON u.id = c.user_id ORDER BY m.joined_at')->fetchAll();
        $by = [];
        foreach ($mem as $m) $by[(string)$m['party_id']][] = ['character' => $m['ch'], 'level' => (int)$m['level'], 'class' => $m['class'], 'player' => $m['player']];
        ok(['parties' => array_map(fn($p) => ['id' => (string)$p['id'], 'name' => $p['name'], 'code' => $p['code'], 'locked' => (bool)$p['locked'], 'gm' => $p['gm'], 'gmEmail' => $p['gm_email'],
            'members' => $by[(string)$p['id']] ?? [], 'pages' => (int)$p['pages'], 'bytes' => (int)$p['bytes'], 'created' => iso($p['created_at']), 'updated' => iso($p['updated_at'])], $parties)]);

    case 'POST admin_reset_link':
        needAdmin();
        $st = db()->prepare('SELECT id, name, email FROM users WHERE id = ?');
        $st->execute([(int)(body()['id'] ?? 0)]);
        $t = $st->fetch();
        if (!$t) fail(404, 'No such account');
        $token = bin2hex(random_bytes(32));
        db()->prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?')->execute([$t['id'], now()]);
        db()->prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)')->execute([hash('sha256', $token), $t['id'], now(86400)]);
        ok(['link' => siteUrl() . '/reset.html#token=' . $token, 'expires' => iso(now(86400)), 'name' => $t['name'], 'email' => $t['email']]);

    case 'POST admin_set_admin':
        $me = needAdmin();
        $b = body();
        $id = (int)($b['id'] ?? 0);
        if ($id === $me['id'] && empty($b['on'])) fail(400, 'You can’t remove your own admin rights here (another admin can)');
        $st = db()->prepare('UPDATE users SET is_admin = ? WHERE id = ?');
        $st->execute([empty($b['on']) ? 0 : 1, $id]);
        if (!$st->rowCount()) { $c = db()->prepare('SELECT 1 FROM users WHERE id = ?'); $c->execute([$id]); if (!$c->fetchColumn()) fail(404, 'No such account'); }
        ok(['ok' => true]);

    case 'POST admin_delete_user':
        $me = needAdmin();
        $b = body();
        $id = (int)($b['id'] ?? 0);
        if ($id === $me['id']) fail(400, 'Delete your own account from Account settings instead');
        $st = db()->prepare('SELECT id, email, is_admin FROM users WHERE id = ?');
        $st->execute([$id]);
        $t = $st->fetch();
        if (!$t) fail(404, 'No such account');
        if (strtolower(trim((string)($b['email'] ?? ''))) !== strtolower($t['email'])) fail(400, 'Type the account’s email exactly to confirm');
        if (isAdminRow($t)) fail(400, 'Remove this account’s admin rights first');
        deleteUserData($id);
        ok(['ok' => true]);

    case 'POST admin_signups':
        needAdmin();
        $b = body();
        $mode = (string)($b['mode'] ?? '');
        if (!in_array($mode, ['open', 'invite', 'closed'], true)) fail(400, 'Unknown sign-up setting');
        if ($mode === 'invite') {
            $code = mb_substr(trim((string)($b['invite'] ?? '')), 0, 60);
            if (mb_strlen($code) < 4) fail(400, 'Pick an invite code of at least 4 characters');
            meta('invite_code', $code);
        }
        meta('signups', $mode);
        ok(['mode' => signupMode(), 'invite' => inviteCode()]);

    default:
        fail(404, 'Unknown route');
}
