# Sign-in screen (24 December 2026)

Owner request: "the screen should not have a lot of information … remove unnecessary items".

**On the card:** broker, DEMO/REAL, account number, server, password, consent, Verify, and "View live markets without an account". One status in the corner says whether the MT5 bridge is ready. If it is not, one line says what to run.

**Behind "Connection details" (nothing was deleted):** connection status, audit log, Disconnect, Forget saved details, bridge token, identity check, diagnostics and the full error text. The owner's consent text is unchanged under "Read the full authorization".

**Behaviour changes**

- The bridge is checked again every 5 s while it does not answer and every 20 s while it does. Before, it was checked once when the page opened, so a page opened before the bridge was ready kept saying OFFLINE. The check is a ping without credentials.
- The first DEMO/REAL choice keeps the details already typed. Switching between DEMO and REAL still disconnects and clears them.
- After verification the password form is replaced by the account summary and Continue.

Consent, the 4-minute window, verification, order confirmation and the bridge itself are unchanged. Rollback: revert the pull request.
