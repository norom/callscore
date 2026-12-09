# Setting up sharing

Sharing needs two free things that you set up once: a small online database (Firebase,
by Google) that holds the score, and a web page (GitHub Pages) that friends open to see
it. You need a Google account and the GitHub account that owns this repository. No card
is asked for, and none should be added: without one the free plan cannot charge you.

Do the steps in this order. The first one tells you whether it will work at all.

## 1. Create the database

1. Open <https://console.firebase.google.com> and sign in with your Google account.
2. Choose **Create a project**, and give it a name, for example `callscore`.
3. When it asks about **Google Analytics**, switch it **off**, and continue. Wait until
   the project is ready.
4. In the left menu choose **Build**, then **Realtime Database**, then **Create Database**.
5. Pick the **location** nearest to you. Choose the nearest one in Europe if you play there.
6. Choose **Start in locked mode**, then **Enable**.
7. If the console asks you to upgrade or to add a payment method at any step, stop:
   sharing cannot be set up from this account. The free plan needs neither.

## 2. Put in the rules

The rules decide who may write to the database. They are what stops a stranger from
changing your match, so do not skip them.

1. Open the file `firebase/database.rules.json` in this repository and copy all of it.
2. In the console, open the database's **Rules** tab, delete what is there, and paste.
3. Choose **Publish**.

## 3. Tell the app where the database is

1. On the **Data** tab, copy the database URL shown at the top. It looks like
   `https://callscore-default-rtdb.europe-west1.firebasedatabase.app`.
2. Open `src/share-config.js` and put it between the quotes of `DATABASE_URL`, without a
   slash at the end:

   ```js
   export const DATABASE_URL = "https://callscore-default-rtdb.europe-west1.firebasedatabase.app";
   ```

The address is public, as the repository is. That is fine: the rules are the protection.

## 4. Turn on GitHub Pages

1. On GitHub, open the repository, then **Settings**, then **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Set the branch to **main** and the folder to **/ (root)**, then **Save**.
4. After a minute or two the page is at `https://norom.github.io/callscore/watch.html`.
   Opening it without an `#id` at the end just shows that there is no link yet.

The changes in steps 2 and 3 must be on `main` for the page to use them.

## 5. Check the rules

In a terminal, in the repository folder, with your database URL:

```sh
tools/check-rules.sh https://callscore-default-rtdb.europe-west1.firebasedatabase.app
```

It sends real requests and should end with `all 28 checks passed`. If any line starts
with `FAIL`, the rules were not pasted or published as they are in the file: go back to
step 2. Each run leaves about 200 bytes of test data behind, which does no harm.

Then build and install the app (see the README; keep the same keystore as before, or the
old app must be uninstalled first and its share link is lost), tap **Share**, and open the link on
another phone.

## If someone fills the database with junk

There is no sign-in, so someone could script many fake links. It cannot cost money, but it
could fill the free storage or the 100 connections. To clear it:

1. In the Firebase console, open **Realtime Database** and the **Data** tab.
2. Hover over the name at the very top of the tree (the database URL), choose the red
   **x** (delete), and confirm. That deletes everything, including everyone's links.

Nobody has to do anything afterwards. The next time an app shares, it finds its link
missing, claims it again, and carries on with the same link. Results that were online
are gone with the rest.
