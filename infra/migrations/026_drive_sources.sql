-- Videos shared from Google Drive and Dropbox, next to uploads and platform links.
ALTER TABLE source_media DROP CONSTRAINT IF EXISTS source_media_provider_check;
ALTER TABLE source_media ADD CONSTRAINT source_media_provider_check CHECK (provider IN ('upload', 'youtube', 'instagram', 'facebook', 'drive', 'dropbox'));
