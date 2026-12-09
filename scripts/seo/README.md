# Search engine submission

The site has two channels for search engines:

| Channel | Who reads it | What it does |
| --- | --- | --- |
| `sitemap.xml` | every engine, Google included | The full list of pages. Read about once a day. |
| `IndexNow` | Bing, Yandex, Naver, Seznam, Yep | A push notification the moment a page changes. |

Google does not take part in the IndexNow protocol, so Google relies on the
sitemap alone. Everything else is unchanged for Google.

## What runs on deploy

`setup.sh` does three things:

1. `scripts/seo/build-sitemap.mjs` writes `sitemap.xml` and `robots.txt` into
   `dist-seo/`.
2. Both files, and the IndexNow key file, are copied to the site root.
3. `scripts/seo/submit-indexnow.mjs` posts the changed URLs to
   `https://api.indexnow.org/indexnow`.

The `lastmod` of a page is the date of the last commit that touched its
sources, so it reflects a real content change and not the time of the deploy.
Bing and Google both ignore a `lastmod` that changes on every deploy.

## The IndexNow key

`scripts/seo/indexnow.key` holds the key. It is not a secret in the usual
sense: the protocol publishes it as a plain text file at the site root so the
engine can confirm that the sender owns the host. It is kept in the repository
so it stays the same across deploys.

To use a different key, replace the file contents, or set `INDEXNOW_KEY` in
the environment.

## Verifying the site with Bing

Bing Webmaster Tools is where the site has to be added by hand, because it
needs an account.

The quickest route, if the site is already verified in Google Search Console:
sign in at <https://www.bing.com/webmasters>, choose **Import**, sign in with
the same Google account, and pick the site. Bing verifies it automatically and
brings the sitemaps across.

To verify it without Google, download `BingSiteAuth.xml` from Bing Webmaster
Tools and drop it into this folder as `scripts/seo/BingSiteAuth.xml`. Setup
publishes it at the site root. The file is not in the repository, because it
belongs to the Bing account.

## Checking that it worked

```bash
curl -s https://marinbrusic.from.hr/sitemap.xml | head
curl -s https://marinbrusic.from.hr/robots.txt
curl -s https://marinbrusic.from.hr/$(cat scripts/seo/indexnow.key).txt
```

The last one has to print the key, otherwise IndexNow replies with `403` and
the submission is refused.
