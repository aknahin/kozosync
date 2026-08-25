// Connection. The password is NOT stored here -- it lives in the OS keychain via
// Services.logins (see src/credentials.js). Only non-secret config belongs in prefs.
pref("extensions.kozosync.serverURL", "");
pref("extensions.kozosync.username", "");
pref("extensions.kozosync.remotePath", "Kindle/Highlights/");

// Triggers. Every mode is independently toggleable; manual sync is always available
// and has no pref.
pref("extensions.kozosync.syncOnReaderOpen", false);
pref("extensions.kozosync.syncPeriodic", false);
pref("extensions.kozosync.periodicIntervalMinutes", 60);

// Networking. Kept short so a slow or offline server never delays opening a PDF.
pref("extensions.kozosync.requestTimeoutMs", 5000);

// Merge behaviour.
pref("extensions.kozosync.adoptExisting", true);
pref("extensions.kozosync.tagCreated", true);
pref("extensions.kozosync.createdTag", "kozosync");
