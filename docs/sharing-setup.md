# Setting up sharing

Sharing needs two free things that you set up once: a small online database (Firebase,
by Google) that holds the score, and a web page (GitHub Pages) that friends open to see
it. You need a Google account and the GitHub account that owns this repository. No card
is asked for, and none should be added: without one the free plan cannot charge you.

Callscore uses the **Realtime Database**, not **Cloud Firestore**. They are different
products in the same console, and it is easy to end up in the wrong one. If you paste
`firebase/database.rules.json` into Firestore's Rules tab, it gives an error about
`rules_version`: that means you are in Firestore.

Do the steps in this order. The first one tells you whether it will work at all.

## 1. Create the database

1. Open <https://console.firebase.google.com> and sign in with your Google account.
2. Choose **Create a project**, and give it a name, for example `callscore`.
3. When it asks about **Google Analytics**, switch it **off**, and continue. Wait until
   the project is ready.
4. In the left menu choose **Databases & Storage**, then **Realtime Database** (not
   Firestore), then **Create Database**.
5. Pick the **location** nearest to you. Choose the nearest one in Europe if you play there.
6. Choose **Start in locked mode**, then **Enable**.
7. If the console asks you to upgrade or to add a payment method at any step, stop:
   sharing cannot be set up from this account. The free plan needs neither.

## 2. Put in the rules

The rules decide who may write to the database. They are what stops a stranger from
changing your match, so do not skip them.

1. Open the file `firebase/database.rules.json` in this repository and copy all of it.
2. In the console, open the **Realtime Database**'s **Rules** tab, delete what is there,
   and paste.
3. Choose **Publish**.

Change the rules only in `firebase/database.rules.json` in the repository, and paste the
whole file into the console each time. Do not edit them only in the console: Firebase
warns against mixing the two ways of editing, and the file and the console would drift
apart.

If you created a Cloud Firestore database by mistake, delete it, or set its rules to deny
everything. Firestore's "test mode" leaves it open to anyone for 30 days.

```
rules_version = '2';
service cloud.firestore { match /{document=**} { allow read, write: if false; } }
```

## 3. Tell the app where the database is

1. On the Realtime Database's **Data** tab, copy the database URL shown at the top. It
   looks like `https://<project>-default-rtdb.<region>.firebasedatabase.app`, for example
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

It sends real requests and should end with `all 30 checks passed`. Each run leaves about
200 bytes of test data behind, which does no harm. If a line starts with `FAIL`, what it
means depends on the check:

- **4 owner writes live (confirms both assumptions)**, **6 no proof after a correct one**
  or **7 only a timestamp it can name**: stop here, and report it. These three are the
  go/no-go for the whole design. They confirm that the database sees the proof sent in the
  same request as the score, and that nobody can reuse an old proof. Without them sharing
  cannot be made safe this way, and it has to change to Firebase's anonymous sign-in,
  which is a change to the app, not to the setup.
- **12 empty match and empty names accepted**: the database leaves out empty strings, so
  a match with no points yet would be refused. Report it: the rules and the app need a
  small change.
- **12 a name of 40 Cyrillic letters accepted**: the database counts a name's length in
  bytes rather than letters, so a name over 20 Cyrillic letters is refused. Report it.
  Until it is fixed, keep names to 20 letters: while a match with a longer name is on the
  board, its score stops on the web and the dot on **Share** stays amber, and once that
  match is in the results, the results on the web stop following the phone until it is
  deleted there. Live sharing of other matches carries on.
- Any other check: usually the rules were not pasted or published as they are in the file.
  Go back to step 2, then run the check again.

Then build and install the app (see the README; keep the same keystore as before, or the
old app must be uninstalled first and its share link is lost), tap **Share**, and open the link on
another phone.

## If someone fills the database with junk

There is no sign-in, so someone could script many fake links. It cannot cost money, but it
could fill the free storage or the 100 connections. To clear it:

1. In the Firebase console, open **Databases & Storage**, then **Realtime Database**, and
   the **Data** tab.
2. Hover over the name at the very top of the tree (the database URL), choose the red
   **x** (delete), and confirm. That deletes everything, including everyone's links.

Nobody has to do anything afterwards. The next time an app shares, it finds its link
missing, claims it again, and carries on with the same link. The results go from the web
with the rest, but each phone still has its own, and puts them back with that first send.
