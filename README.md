# KrishiMitra — Agricultural Information Portal

**Project title:** Enhancing User Experience in Agricultural Information Portals for Indian Farmers

## Project folders

- `frontend/` contains the public portal, admin pages, JavaScript, styles and images.
- `backend/` contains the Node server, SQLite data and optional environment configuration.
- The root `server.js` starts the backend and serves the frontend on the same port.

## Run
### Option A — Full Server Mode (Recommended for Live WhatsApp OTP & Daily Mandi Sync)
1. Ensure Node.js 22.13 or newer is installed (the crop catalog uses built-in SQLite).
2. Copy `backend/.env.example` to `backend/.env` and add optional API keys:
   - `WHATSAPP_TOKEN` & `WHATSAPP_PHONE_NUMBER_ID` (Meta WhatsApp Business Cloud API)
   - `DATA_GOV_API_KEY` (data.gov.in Agmarknet Daily Mandi Prices API)
3. Run:
   ```bash
   node server.js
   ```
4. Open `http://localhost:3000` in your browser.
   *(If `.env` keys are omitted, the server runs in Demo OTP mode and keyless district mandi quotes.)*

### Option B — Static Preview
Open `frontend/index.html` directly in a browser (uses client-side Demo OTP fallback and Open-Meteo live weather). Run the Node server to use database-backed services.

## District crop data

The server initializes SQLite from `backend/crop-data.sql` on startup. The SQL file defines and seeds districts, crops, and their district mappings from the supplied reference PDFs. After OTP verification, allow browser location access to resolve the farmer's district and taluk from GPS. The crop section shows crops and major soil types for the detected district. Location permission and a reverse geocoding response are required. The references provide district-level coverage. Market values in the cultivation guides are dated reference figures.

To translate PDF-only crop details and district soils, set GOOGLE_TRANSLATE_API_KEY in the server environment with Google Cloud Translation enabled, then restart the server. The bundled translations cover portal labels, crop names, and the original multilingual guides.

## Included Features
- **Farmer Login via WhatsApp OTP**: 10-digit phone verification + 4-digit OTP modal (demo mode when WhatsApp credentials are absent).
- **Access Gating**: Crop "View Guide", Scheme "View Full Details", Crop Insurance & Claim Protection details, and the entire Mandi Prices section require Farmer Login.
- **Logged-in Farmer Location Bar**: Automatically detects farmer GPS coordinates & district/village on login and displays local live weather.
- **SPA Page-Slide Navigation**: Once logged in, clicking any section in the navigation slides that section in like a separate page rather than scrolling down.
- **8 Crops & 8 Schemes + Crop Insurance Hub**: Complete cultivation guides, Central & Karnataka schemes, PMFBY, RWBCIS, Karnataka Samrakshane, and 4-step claim protection.
- **Live Weather**: Powered by Open-Meteo (GPS location and irrigation advisory).
- **District Mandi Price Sync**: Once GPS resolves the district, the portal shows the latest reported local APMC quote for each matching crop, including market, variety, and report date. By default, district quotes use the free [Mandi Price API](https://mandi-api.vercel.app/docs), which republishes AGMARKNET data. A DATA_GOV_API_KEY is optional for a direct feed. The app filters each quote by district and shows the original report date. The legacy statewide endpoint remains available for existing clients.  `server.js` refreshes APMC rates from Agmarknet (`data.gov.in`) every 15 minutes and the portal polls `/api/mandi-prices` continuously when logged in.
- **4 Languages**: English, Kannada (`ಕನ್ನಡ`), Hindi (`हिन्दी`), and Marathi (`मराठी`) across the entire portal.

## Useful Official Portals
- PM-KISAN: https://pmkisan.gov.in/
- PMFBY: https://pmfby.gov.in/
- Karnataka Samrakshane: https://samrakshane.karnataka.gov.in/
- Karnataka Raitha Mitra: https://raitamitra.karnataka.gov.in/
- Soil Health Card: https://soilhealth.dac.gov.in/
- e-NAM / Agmarknet Data: https://data.gov.in/

## Farmer Services catalog

Run the Node server to use Farmer Services. It seeds a separate SQLite database,
`backend/.farmer-services.sqlite`, from `backend/farmer-services.sql`. The browser reads the catalog
through `GET /api/farmer-services`. The database stores public guidance and official
links only. Edit the seed SQL and restart the server to publish changes.

## Admin feedback on a hosted site

Open /1563 on localhost to view the Contact inbox. On a public deployment, use HTTPS and set KRISHI_ADMIN_PASSWORD to a strong, unique password in the hosting dashboard. Open /1563 on that same hosted address and sign in with the user name admin and that password. The Contact form and Admin inbox must use the same deployment to see the same SQLite records.

For durable hosted data, set KRISHI_DATA_DIR to the mount path of your persistent disk, such as /var/data. Existing data can be carried over by copying the SQLite files to the mount while the application is stopped. Leave KRISHI_DATA_DIR unset for the existing local storage in backend/. Public hosting without a persistent disk can lose records after a restart or redeploy.

On Render, contact submissions require external PostgreSQL or a mounted persistent disk. Before redeploying, back up any existing SQLite files you need to retain. On a disk-enabled Render service, mount the disk at `/var/data`, set `KRISHI_DATA_DIR=/var/data` in Environment, restore any existing database files into that directory, and deploy. The contact endpoint returns a temporary error until storage is configured, so a submission is only acknowledged when it can be saved to the configured store. Local development continues using SQLite on the local filesystem.

### External PostgreSQL for feedback without a Render disk

1. Create a Supabase project. In **SQL Editor**, run `backend/contact-postgres.sql`.
2. Copy the project URL and create a server-side **secret** API key (`sb_secret_…`) in Supabase.
3. On the backend host, set `KRISHI_CONTACT_SUPABASE_URL=https://<project-ref>.supabase.co` and `KRISHI_CONTACT_SUPABASE_SECRET` to that secret key. On Render these are service environment variables, and no persistent disk is needed for contact feedback. Leave `KRISHI_DATA_DIR` unset when using Render without a disk.
4. Deploy, submit a fresh message, and check the Contact inbox at `/1563`.

The Contact form and inbox both use PostgreSQL when these settings are present. Existing SQLite feedback stays in its original database and is not automatically migrated. Keep the secret out of Git and the browser.
