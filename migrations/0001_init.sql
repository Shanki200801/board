CREATE TABLE boards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position REAL NOT NULL,
  color TEXT NOT NULL DEFAULT '',
  archived_at INTEGER
);
CREATE TABLE columns (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  name TEXT NOT NULL,
  position REAL NOT NULL
);
CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  position REAL NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  external_id TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE INDEX cards_board_column_position ON cards (board_id, column_id, position);
CREATE TABLE corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  from_board TEXT NOT NULL,
  to_board TEXT NOT NULL,
  at INTEGER NOT NULL
);

INSERT INTO boards (id, name, description, position) VALUES
  ('personal', 'Personal Projects', 'Side projects, code and things I''m building for myself', 1),
  ('work', 'Work Projects', 'Tasks and ideas for my job', 2),
  ('irl', 'IRL Todos', 'Errands, chores and real-world things to do', 3),
  ('ideas', 'Ideas', 'Thoughts, someday-maybes and anything else (default)', 4);
INSERT INTO columns (id, board_id, name, position)
  SELECT b.id || '-' || c.k, b.id, c.name, c.position FROM boards b
  CROSS JOIN (SELECT 'todo' k, 'Todo' name, 1 position UNION ALL SELECT 'doing', 'Doing', 2 UNION ALL SELECT 'done', 'Done', 3) c;
