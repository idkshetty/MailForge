# MailForge Google OAuth submission

Use these public URLs in Google Auth Platform → Branding:

| Field | Value |
| --- | --- |
| App name | MailForge |
| Application home page | https://idkshetty.github.io/MailForge/about.html |
| Privacy policy | https://idkshetty.github.io/MailForge/privacy.html |
| Terms of service | https://idkshetty.github.io/MailForge/terms.html |
| Support page | https://idkshetty.github.io/MailForge/support.html |
| Support and developer contact email | work.vishnushetty@gmail.com |

Keep the OAuth redirect URI at `https://idkshetty.github.io/MailForge/`.
The public About page is the review homepage; it is not the OAuth callback.

## Accurate use description

MailForge is a private operational email tool used by a website operator to send
order confirmations, payment/fulfilment updates and customer correspondence,
including for hehe.cafe. The operator connects Gmail. Email recipients do not
authorize their Google accounts in MailForge. Do not describe it as a public
multi-user mailbox service.

The Gmail connection requests `openid`, `email` and
`https://www.googleapis.com/auth/gmail.send`. Firebase Google sign-in separately
uses basic profile identity. Match the scopes declared in each actual OAuth
client; do not add inbox-reading scopes for future features.

Suggested gmail.send justification:
“MailForge sends order and customer-update messages prepared or queued by the
authorized website operator from the Gmail account they connect. It needs
gmail.send to deliver those messages, including scheduled sends. It does not
need Gmail inbox access.”

## Before submitting

- Enable Gmail API in the project that owns the OAuth client. The connected
  client's project is `371597489469`; it may differ from the Firebase project.
- Set the support email in Branding. Google may require that email account to
  belong to the project or to an eligible Google Group before it can be selected.
- Complete ownership verification for the domains Google requests using a
  project owner/editor account. Pages publication alone does not verify ownership.
  For GitHub Pages, use an appropriate Search Console URL-prefix property and
  the verification method Google offers; do not claim ownership of all github.io.
  If you use a verification HTML file, explicitly include it in the Pages
  workflow artifact. Do not widen the artifact to the entire repository.
- Review the actual audience and Google's documented verification exceptions.
  Being a single operator is different from claiming that the business use is
  noncommercial. Describe the actual workflow.
- Record the real sign-in/consent flow and a successful send, showing the app
  name, OAuth client ID and how the permission is used. Keep secrets and
  unrelated customer information out of the recording.
- Submit through Google's Branding / Verification Center only after the app
  works and the displayed identity, support email, scopes and pages agree.

No verification request has been submitted by these code changes.
Publication does not mean Google has approved the app.

Sources:
- [Brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)
- [Sensitive-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
