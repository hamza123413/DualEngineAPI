# DualEngineAPI — Node.js / Vercel

## Deploy from Android
1. Create a GitHub repository and upload these files, keeping the `api` folder.
2. Import the repository in Vercel.
3. In Vercel → Project → Settings → Environment Variables, add:
   - Name: `TMDB_API_KEY`
   - Value: your TMDB API key
   - Environments: Production, Preview, Development
4. Redeploy the project after adding the variable.

## API examples
Replace `YOUR-VERCEL-DOMAIN` with the deployment domain:

- `/api?action=discover&type=movie&page=1`
- `/api?action=discover&type=tv&page=1`
- `/api?action=search&query=avatar`
- `/api?action=details&id=YOUR_TMDB_ID&type=movie`
- `/api?action=details&id=YOUR_TMDB_ID&type=tv`
- `/api?action=season_details&id=YOUR_TV_TMDB_ID&s=1`

The `stream_sources` action is intentionally not implemented: use only video sources you own or are authorized to distribute.

## Notes
- The in-memory cache is temporary and may reset when Vercel scales or restarts serverless instances.
- Never put the TMDB API key in Blogger HTML or browser-side JavaScript.
- Add any additional Blogger/custom-domain origins to `ALLOWED_ORIGINS` in `api/index.js`.
