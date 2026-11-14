# Jenkins deployment settings for NetZero auth

The deployment helpers validate `JWT_ISSUER` for backend releases. The main API and chat read the key files mounted by production Compose. The shared frontend build helper passes the optional `REACT_APP_NETZERO_ASEM_LOGIN_ENABLED` flag and defaults it to `false`.

The local deployment suite passed all 21 tests, including missing backend settings, dirty checkout preservation, frontend publication and rollback, and the public flag with and without an explicit setting. Both Compose examples passed quiet validation. The API, chat and frontend suites and 39 disposable MySQL auth tests passed. The frontend production build completed with lint and dependency-data warnings.

The Jenkins runner invokes installed helper copies. Sync the reviewed helpers on the host before a production release. Follow the existing guide for the local-auth schema upgrade, protected key setup, coordinated API and frontend activation, and fresh sign-ins. This verification used local fixtures. [Deployment guide](../../DOCKER-AND-DEPLOYMENT-GUIDE.md#local-sessions-and-optional-asem-sign-in).
