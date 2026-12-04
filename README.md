# CM Apps Login

The GitHub Pages entry point lives in `docs/`. Continue with Google opens the
Apps Script web app, where Google handles authentication and the script shows
the signed-in account. The web app runs as the visitor and requests access to
their email address.

## Google Apps Script deployment

1. Enable the Apps Script API in [Google Apps Script settings](https://script.google.com/home/usersettings).
2. From this directory, authenticate and deploy with clasp 3:

   ```sh
   pnpm dlx @google/clasp@3 login
   pnpm dlx @google/clasp@3 create-script --title "CM Apps Login" --type standalone --rootDir apps-script
   pnpm dlx @google/clasp@3 push
   pnpm dlx @google/clasp@3 create-deployment --description "CM Apps Login"
   pnpm dlx @google/clasp@3 list-deployments
   ```

3. If clasp does not list a Web app URL for the deployment, check **Deploy →
   Manage deployments** in the Apps Script editor. Select **Web app** if needed,
   with **Execute as user accessing the web app** and **Anyone with a Google
   account**. Use the resulting versioned URL ending in `/exec`.
4. Set `CM_APPS_SCRIPT_URL` in `docs/config.js` to that URL. For later releases,
   push the changes and use `clasp redeploy DEPLOYMENT_ID` to preserve the URL.

## GitHub Pages and DNS

Publish from the repository's `main` branch and `/docs` folder in **Settings →
Pages**. Set the custom domain to `login.charlesmaus.com`, then set the DNS
`CNAME` for `login` to the repository owner's `github.io` hostname
(`quinmaus.github.io` if hosted under the connected account). Enable **Enforce
HTTPS** when GitHub has issued the certificate.

Test the HTTPS page in a private window with a Google account allowed to use
the web app. Continue with Google should open the Google sign-in flow and
then show the signed-in email on the Apps Script page.

## Future CM Apps

This is the shared sign-in entry point. Each future app will need its own
verified session and access checks. For cross-app sign-in, integrate a supported
identity provider and validate its identity tokens on each app's backend before
creating an app session.
