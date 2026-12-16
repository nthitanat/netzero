-- Development-only current image fixture: event_images. Apply after canonical INSERT files.
INSERT INTO event_images (event_id, role, relative_path, mime_type, size_bytes, file_modified_ms, version) VALUES (1, 'thumbnail', 'events/thumbnail/1/thumbnail_1.png', 'image/png', 1514465, 1757763825928, 1);
INSERT INTO event_images (event_id, role, relative_path, mime_type, size_bytes, file_modified_ms, version) VALUES (1, 'poster', 'events/posterImage/1/poster_1.png', 'image/png', 1514465, 1757763825924, 1);

-- Images for development events 9001 and 9002 (each event's Glocal cover image, used as thumbnail and poster).
-- Copy the files to the listed paths under netzero-server/files.
INSERT IGNORE INTO event_images (event_id, role, relative_path, mime_type, size_bytes, file_modified_ms, version) VALUES
  (9001, 'thumbnail', 'events/thumbnail/9001/thumbnail_9001.jpg', 'image/jpeg', 777672, 1790759680111, 1),
  (9001, 'poster', 'events/posterImage/9001/poster_9001.jpg', 'image/jpeg', 777672, 1790759680111, 1),
  (9002, 'thumbnail', 'events/thumbnail/9002/thumbnail_9002.jpg', 'image/jpeg', 190415, 1790759680107, 1),
  (9002, 'poster', 'events/posterImage/9002/poster_9002.jpg', 'image/jpeg', 190415, 1790759680107, 1);
