"""Run real NetZero deployment scripts against disposable Git/web-root fixtures."""
import itertools
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
STUB = r'''#!/usr/bin/env python3
import os,sys,pathlib
name=pathlib.Path(sys.argv[0]).name
args=sys.argv[1:]
if name=='sudo':
 while args and args[0].startswith('-'):
  flag=args.pop(0)
  if flag=='-p': args.pop(0)
 os.execvp(args[0],args)
if name=='flock': sys.exit(int(os.environ.get('FAIL_LOCK','0')))
if name=='sleep': sys.exit(0)
with open(os.environ['TEST_LOG'],'a') as log: log.write(name+' '+str(pathlib.Path.cwd().name)+' '+' '.join(args)+'\n')
if name in ('ssh','sshpass','scp','docker'): sys.exit(int(os.environ.get('FAIL_BACKEND','0')))
if name=='npm' and args[0]=='run':
 target=pathlib.Path.cwd().name.removesuffix('-client')
 assert target=='netzero', 'NetZero must never build Glocal'
 if os.environ.get('FAIL_BUILD')==target: sys.exit(31)
 assert os.environ['REACT_APP_API_BASE_URL']=='http://localhost:3001'
 assert os.environ['REACT_APP_NETZERO_ASEM_LOGIN_ENABLED']==os.environ.get('EXPECT_ASEM_LOGIN_ENABLED','false')
 assert not os.environ.get('REACT_APP_SECRET_LEAK')
 assert not os.environ.get('PUBLIC_URL')
 assert os.environ.get('INLINE_RUNTIME_CHUNK')=='false', 'the LIFF policy needs a build without the inline runtime'
 path=pathlib.Path(os.environ['BUILD_PATH']); path.mkdir(parents=True)
 inline='<script>!function(){}()</script>' if os.environ.get('INLINE_BUILD')==target else ''
 (path/'index.html').write_text(inline+'new-'+target)
 asset=path/'static/js/main.js'; asset.parent.mkdir(parents=True)
 asset.write_text('new-'+target)
if name=='curl':
 url=next(a for a in args if a.startswith('http'))
 output=pathlib.Path(args[args.index('-o')+1])
 if '/health' in url: output.write_text('ok')
 else:
  target=url.split('/')[3]
  assert target=='netzero', 'NetZero must never publish Glocal'
  if os.environ.get('FAIL_URL')==target: sys.exit(22)
  published=pathlib.Path(os.environ['TEST_WEB'])/target
  if os.environ.get('CHECK_WEB_PERMS')=='1':
   index=published/'index.html'
   asset=published/'static/js/main.js'
   if not all(path.stat().st_mode & 0o005 == 0o005 for path in (published,asset.parent.parent,asset.parent)): sys.exit(22)
   if not all(path.stat().st_mode & 0o004 for path in (index,asset)): sys.exit(22)
  text='wrong' if os.environ.get('WRONG_URL')==target else (published/'index.html').read_text()
  output.write_text(text)
if name=='mv':
 assert not any('/glocal' in a for a in args), 'NetZero must not move the recovery Glocal tree'
 if os.environ.get('FAIL_SWAP') and '.netzero-stage-' in args[-2] and args[-2].endswith('/'+os.environ['FAIL_SWAP']): sys.exit(39)
 os.execv('/bin/mv',['mv']+args)
'''


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='netzero-deploy-test-')
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.source = self.base / 'source'
        self.source.mkdir()
        app = self.source / 'netzero-client'
        app.mkdir()
        for name in ('package.json', 'package-lock.json'):
            (app / name).write_text('{}')
        # The publish step runs the checkout's own inline-script check (design 7.4).
        checks = self.source / 'tests/architecture'
        checks.mkdir(parents=True)
        shutil.copy2(ROOT / 'tests/architecture/checkNoInlineScripts.cjs', checks / 'checkNoInlineScripts.cjs')
        # The source fixture deliberately contains no glocal-client directory.
        (self.source / 'docker-compose.prod.yml').write_text('services: {}\n')
        self.git('init', '-b', 'main', cwd=self.source)
        self.git('add', '.', cwd=self.source)
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture', cwd=self.source)
        self.checkout = self.base / 'checkout'
        self.web = self.base / 'web'
        self.log = self.base / 'commands.log'
        self.log.write_text('')
        for target in ('netzero', 'glocal', 'other'):
            app = self.web / target
            app.mkdir(parents=True)
            (app / 'index.html').write_text('old-' + target)
        self.glocal_inode = (self.web / 'glocal').stat().st_ino
        bindir = self.base / 'bin'
        bindir.mkdir()
        for name in ('sudo', 'flock', 'sleep', 'docker', 'npm', 'curl', 'mv', 'ssh', 'sshpass', 'scp'):
            file = bindir / name
            file.write_text(STUB)
            file.chmod(0o755)
        self.env = dict(os.environ, PATH=str(bindir) + ':' + os.environ['PATH'], TEST_LOG=str(self.log), TEST_WEB=str(self.web), REACT_APP_SECRET_LEAK='private')
        self.config = self.base / 'upload.env'
        self.values = {}
        for line in (ROOT / '.env.production.example').read_text().splitlines():
            if line and not line.startswith('#') and '=' in line:
                key, value = line.split('=', 1)
                self.values[key] = 'fixture' if not value or value == 'replace-me' else value
        self.values.update(DEPLOY_PATH=str(self.checkout), WEB_ROOT=str(self.web), PUBLIC_SITE_URL='http://fixture', REPO_URL=str(self.source), REACT_APP_API_BASE_URL='http://localhost:3001', REMOTE_PASSWORD='fixture')
        self.write_config()

    def git(self, *args, cwd=None):
        return subprocess.run(['git', *args], cwd=cwd, check=True, capture_output=True)

    def write_config(self):
        self.config.write_text(''.join(key + '=' + shlex.quote(value) + '\n' for key, value in self.values.items()))

    def run_deploy(self, frontend='netzero', backend='skip', action='deploy', private_umask=False, **env):
        return subprocess.run(['bash', str(ROOT / 'scripts/deploy-on-host.sh'), action, frontend, backend, str(self.config)], env=dict(self.env, **env), capture_output=True, text=True, preexec_fn=(lambda: os.umask(0o077)) if private_umask else None)

    def assert_glocal_untouched(self):
        self.assertEqual((self.web / 'glocal/index.html').read_text(), 'old-glocal')
        self.assertEqual((self.web / 'glocal').stat().st_ino, self.glocal_inode)
        self.assertEqual((self.web / 'other/index.html').read_text(), 'old-other')
        self.assertFalse(list((self.web / '.netzero-releases').glob('*/glocal')))

    def assert_old(self):
        self.assertEqual((self.web / 'netzero/index.html').read_text(), 'old-netzero')
        self.assert_glocal_untouched()

    def test_every_target_combination(self):
        for frontend, backend in itertools.product(('netzero', 'none'), ('deploy', 'skip')):
            with self.subTest(frontend=frontend, backend=backend):
                (self.web / 'netzero/index.html').write_text('old-netzero')
                self.log.write_text('')
                result = self.run_deploy(frontend, backend)
                if (frontend, backend) == ('none', 'skip'):
                    self.assertNotEqual(result.returncode, 0)
                    self.assert_old()
                    continue
                self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
                self.assertEqual((self.web / 'netzero/index.html').read_text(), 'new-netzero' if frontend == 'netzero' else 'old-netzero')
                self.assert_glocal_untouched()
                commands = self.log.read_text()
                self.assertEqual('docker ' in commands, backend == 'deploy')
                self.assertEqual('npm netzero-client' in commands, frontend == 'netzero')
                self.assertNotIn('glocal-client', commands)
                if backend == 'deploy':
                    self.assertIn('up -d --no-build --no-deps netzero-server netzero-chat-server', commands)

    def test_frontend_only_requires_no_backend_settings(self):
        public = {'NODE_ENV', 'REPO_URL', 'DEPLOY_PATH', 'WEB_ROOT', 'PUBLIC_SITE_URL', 'REMOTE_PASSWORD', 'REACT_APP_API_BASE_URL', 'REACT_APP_CHAT_API_BASE_URL', 'REACT_APP_USE_REAL_TREE_API'}
        self.values = {k: v for k, v in self.values.items() if k in public}
        self.write_config()
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('docker ', self.log.read_text())
        self.assert_glocal_untouched()

    def test_frontend_build_receives_enabled_asem_sign_in(self):
        self.values['REACT_APP_NETZERO_ASEM_LOGIN_ENABLED'] = 'true'
        self.write_config()

        result = self.run_deploy(EXPECT_ASEM_LOGIN_ENABLED='true')

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.web / 'netzero/index.html').read_text(), 'new-netzero')

    def test_missing_backend_config_fails_before_checkout(self):
        for key in ('JWT_ISSUER', 'CHAT_VECTOR_STORE_ID'):
            with self.subTest(key=key):
                value = self.values.pop(key)
                self.write_config()
                result = self.run_deploy('netzero', 'deploy')
                self.values[key] = value
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f'Set {key}', result.stderr)
                self.assertFalse(self.checkout.exists())
                self.assert_old()

    def test_build_failure_leaves_frontend_and_backend_untouched(self):
        result = self.run_deploy('netzero', 'deploy', FAIL_BUILD='netzero')
        self.assertNotEqual(result.returncode, 0)
        self.assert_old()
        self.assertNotIn(' up ', self.log.read_text())

    def test_backend_failure_does_not_publish_frontend(self):
        result = self.run_deploy('netzero', 'deploy', FAIL_BACKEND='1')
        self.assertNotEqual(result.returncode, 0)
        self.assert_old()

    def test_failed_url_restores_previous_build(self):
        result = self.run_deploy(FAIL_URL='netzero')
        self.assertNotEqual(result.returncode, 0)
        self.assert_old()

    def test_wrong_url_content_rolls_back(self):
        result = self.run_deploy(WRONG_URL='netzero')
        self.assertNotEqual(result.returncode, 0)
        self.assert_old()

    def test_swap_failure_restores_previous_build(self):
        result = self.run_deploy(FAIL_SWAP='netzero')
        self.assertNotEqual(result.returncode, 0)
        self.assert_old()

    def test_inline_script_build_is_never_published(self):
        result = self.run_deploy('netzero', 'skip', INLINE_BUILD='netzero')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('inline script', result.stderr)
        self.assert_old()
        self.assertFalse(list((self.web / '.netzero-releases').glob('*/netzero')))

    def test_publish_checks_the_staged_page_before_the_swap(self):
        script = (ROOT / 'scripts/deploy-on-host.sh').read_text()
        check = script.index('checkNoInlineScripts.cjs')
        self.assertLess(script.index('remote_sudo cp -R -- "$build_dir/$target" "$stage_dir/$target"'), check)
        self.assertLess(check, script.index('remote_sudo mv -- "$stage_dir/$target" "$WEB_ROOT/$target"'))
        self.assertIn('"$stage_dir/$target/index.html"', script[check:check + 200])

    def test_client_settings_build_without_the_inline_runtime(self):
        result = subprocess.run(['bash', '-c', 'set -e; source "$1"; INLINE_RUNTIME_CHUNK=true; export_client_settings netzero; printf %s "$INLINE_RUNTIME_CHUNK"; env | grep -c ^INLINE_RUNTIME_CHUNK=false', 'test', str(ROOT / 'scripts/deploy-targets.sh')], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, 'false1\n')

    def test_previous_build_retained_on_success(self):
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        copies = list((self.web / '.netzero-releases').glob('*/netzero/index.html'))
        self.assertEqual(len(copies), 1)
        self.assertEqual(copies[0].read_text(), 'old-netzero')
        self.assert_glocal_untouched()

    def test_public_build_readable_under_private_umask(self):
        result = self.run_deploy(private_umask=True, CHECK_WEB_PERMS='1')
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual((self.web / 'netzero/index.html').read_text(), 'new-netzero')
        self.assert_glocal_untouched()

    def test_uploads_survive_repository_refresh(self):
        self.git('clone', str(self.source), str(self.checkout))
        uploads = self.checkout / 'netzero-server/files'
        uploads.mkdir(parents=True)
        (uploads / 'sentinel').write_text('keep')
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((uploads / 'sentinel').read_text(), 'keep')

    def test_jenkins_backend_refuses_dirty_checkout_before_reset(self):
        self.git('clone', str(self.source), str(self.checkout))
        compose = self.checkout / 'docker-compose.prod.yml'
        compose.write_text('locally reviewed production change\n')

        result = self.run_deploy('none', 'deploy', NETZERO_REQUIRE_CLEAN_CHECKOUT='true')

        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Production checkout has local changes', result.stderr)
        self.assertEqual(compose.read_text(), 'locally reviewed production change\n')
        self.assertEqual(self.log.read_text(), '')
        self.assert_old()

    def test_lock_contention_fails_before_changes(self):
        result = self.run_deploy(FAIL_LOCK='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.checkout.exists())
        self.assert_old()

    def test_invalid_selection_fails_before_changes(self):
        result = self.run_deploy('invalid')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.checkout.exists())
        self.assert_old()

    def test_retired_host_targets_fail_before_configuration_and_publication(self):
        self.config.unlink()
        for frontend, action in itertools.product(('glocal', 'both'), ('deploy', 'start', 'stop', 'restart', 'logs', 'status')):
            with self.subTest(frontend=frontend, action=action):
                result = self.run_deploy(frontend, action=action)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('ASEM/asemlll-platform', result.stderr)
                self.assertNotIn('No such file', result.stderr)
                self.assertEqual(self.log.read_text(), '')
                self.assertFalse(self.checkout.exists())
                self.assert_old()

    def test_retired_local_targets_fail_before_env_and_connect(self):
        for frontend, action in itertools.product(('glocal', 'both'), ('deploy', 'start', 'stop', 'restart', 'logs', 'status')):
            with self.subTest(frontend=frontend, action=action):
                result = subprocess.run(['bash', str(ROOT / 'scripts/remote-deploy.sh'), '--frontend', frontend, '--action', action, '--env-file', str(self.base / 'missing.env')], env=self.env, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('ASEM/asemlll-platform', result.stderr)
                self.assertNotIn('Missing ', result.stderr)
                self.assertEqual(self.log.read_text(), '')
                self.assert_old()

    def test_retired_native_and_start_targets_fail_before_client_or_docker(self):
        for frontend in ('glocal', 'both'):
            for command in (['scripts/start.sh', frontend], ['scripts/client-command.sh', 'development', frontend, 'start']):
                result = subprocess.run(['bash', str(ROOT / command[0]), *command[1:]], env=self.env, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('ASEM/asemlll-platform', result.stderr)
                self.assertEqual(self.log.read_text(), '')
                self.assert_old()

    def test_development_default_and_backend_only(self):
        fixture = self.base / 'development'
        (fixture / 'scripts').mkdir(parents=True)
        for name in ('start.sh', 'deploy-targets.sh'):
            shutil.copy2(ROOT / 'scripts' / name, fixture / 'scripts' / name)
        (fixture / '.env.development').write_text('NODE_ENV=development\n')
        for selection in ([], ['netzero'], ['none']):
            self.log.write_text('')
            result = subprocess.run(['bash', str(fixture / 'scripts/start.sh'), *selection], env=self.env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            commands = self.log.read_text()
            self.assertIn('up -d --build netzero-server netzero-chat-server', commands)
            self.assertNotIn('netzero-db', commands)
            self.assertEqual('netzero-client' in commands, selection != ['none'])
            self.assertNotIn('glocal', commands + result.stdout)
            self.assertNotIn('down', commands)

    def test_management_leaves_frontends_and_root_config_intact(self):
        self.git('clone', str(self.source), str(self.checkout))
        root_env = self.checkout / '.env.production'
        root_env.write_text('NODE_ENV=production\n')
        for action in ('start', 'stop', 'restart', 'logs', 'status'):
            result = self.run_deploy('none', 'skip', action=action)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(root_env.read_text(), 'NODE_ENV=production\n')
            self.assert_old()

    def test_local_entrypoint_menu_dry_run(self):
        result = subprocess.run(['bash', str(ROOT / 'scripts/remote-deploy.sh'), '--dry-run'], input='1\n1\nn\n', env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('frontend: netzero; backend: skip', result.stdout)
        self.assertEqual(self.log.read_text(), '')


if __name__ == '__main__':
    unittest.main()
