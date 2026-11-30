// Must precede imports of the bot modules; no production database is used.
process.env.DATABASE_URL = 'mysql://offline:offline@127.0.0.1:1/offline'
