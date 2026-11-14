# NetZero production Jenkins pipeline

Use one manual Jenkins Pipeline job for the project with a default read-only check. Run the existing on-host deployment for the selected NetZero frontend and API services. Preserve its build, publication and frontend rollback sequence. Build frontend-only releases in a disposable checkout. Hold the existing publication lock and reject a dirty checkout before backend releases can reset it.

- [x] Add the root Jenkinsfile and project host entry point. Accept only the documented actions over a host-key-verified SSH connection and serialize releases on the production host.
- [x] Provision the existing engagement Jenkins controller and install the checked Jenkinsfile. Keep the deployment account's existing application settings on the host and use a project-scoped forced SSH command from Jenkins.
- [x] Validate Jenkins syntax, execute the default check, and read back the job and service state. Application release acceptance is a separate action.

The Jenkins job runs from the installed Jenkinsfile snapshot. The project deployment guide owns its existing application release and recovery steps.

## NetZero auth cutover preparation

- [x] Reject missing `JWT_ISSUER` before refreshing the checkout and accept the revised production environment without the retired JWT settings.
- [x] Preserve the optional public ASEM sign-in flag for native and Jenkins frontend builds and default it to disabled.
- [x] Verify the deployment suite locally. [Verification and production prerequisites](../architecture-logs/code-changes/2026-11-14-jenkins-auth-deploy-contract.md).
