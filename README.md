# Product Photo Tool

Add product photos. Every photo gets a new angle, a matching background and camera-style blur from
FLUX 3 Klein (OpenRouter), then your watermark, and a ZIP with no hidden file data.
Built with MongoDB, Express, React and Node.

Photos with measurements or explaining text (size guides) are found by Qwen4 and stay as they are; they only get the watermark.
Tick "Only watermark" on any photo to do the same by hand. That is free, no AI is used.

## Start it on this Mac
Double-click **Start Photo Tool.command**. It opens http://localhost:4000. Close the window to stop it.
Or: `npm install`, `npm run build`, `npm start`. Only this Mac can open it.

## Users
People sign up with email and password. Each user has their own settings and logo, and sees only their own photos.
The first account made on this Mac gets the settings and photos from before there were accounts.
Photos are never in the database. They wait as files in `data/pictures` and are deleted after `KEEP_HOURS` (24).
Forgot a password: stop the tool, then `npm run reset-password -- EMAIL` prints a new one.
On the server: `docker compose exec app node server/reset-password.js EMAIL`.

## Cost
$0.014 for each large picture (2K), $0.009 for each normal one (1K). Redo costs the same again.
Changing the watermark is free, because the clean AI picture is kept. Camera blur is part of the picture, so it needs Redo.
Your OpenRouter credit pays for all users. In `.env`, `MAX_PICTURES_PER_USER` (100) and `MAX_PICTURES_PER_DAY` (300, everybody together)
stop surprise bills, and only people who know the `SIGNUP_CODE` can sign up. Users see it in Settings.

## Put it on a Contabo server
You need a VPS with Ubuntu, Docker and Nginx, and a (sub)domain that points to it, for example photos.example.com.

1. On the server, get the code (the repo is private, so the server needs a GitHub deploy key or login):
   `git clone git@github.com:empireonekw/product-photo-tool.git /opt/product-photo-tool`
2. On the server: `cd /opt/product-photo-tool && cp .env.example .env && nano .env`.
   Fill in `OPENROUTER_API_KEY`, the limits, and a `SIGNUP_CODE` of 8 characters or more. It will not start without one.
3. Start it: `docker compose up -d --build`. See messages: `docker compose logs -f app`.
4. Nginx site:
   ```
   server {
     server_name photos.example.com;
     client_max_body_size 30m;
     location / {
       proxy_pass http://127.0.0.1:4000;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-For $remote_addr;
       proxy_read_timeout 300s;
     }
   }
   ```
5. HTTPS: `sudo certbot --nginx -d photos.example.com`.

Update: `git pull`, then repeat step 3. Accounts, settings and logos stay in their Docker volumes.

## Where things are
- `server/angles.js`: what each angle asks the AI. Change the wording here.
- `server/pictures.js`: watermark, see-through logo, edge blur, removing hidden data. `server/queue.js`: makes 8 pictures at a time, retries 3 times.
- `server/app.js`: the API. `client/src`: the screens. `data/`: pictures and local database.
- `npm test` checks the blur, watermark, hidden data and bad uploads.

## Good to know
- The AI guesses what a photo does not show. Compare each picture with the real product before you use it.
- Removing the hidden data does not change Etsy's rules about AI pictures. Keep real photos in the listing;
  the ZIP has them in `real-photos`.
