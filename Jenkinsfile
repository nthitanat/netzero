pipeline {
    agent { label 'main-ci' }

    options {
        skipDefaultCheckout()
        buildDiscarder(logRotator(numToKeepStr: '30'))
        timeout(time: 30, unit: 'MINUTES')
    }

    parameters {
        string(name: 'REVISION', defaultValue: 'refs/heads/main', description: 'Git commit from the main push, or main for a manual build.')
        string(name: 'DELIVERY', defaultValue: '', description: 'GitHub webhook delivery ID.')
    }

    stages {
        stage('Checkout') {
            steps {
                deleteDir()
                script {
                    def source = checkout scm
                    env.CI_REVISION = source.GIT_COMMIT
                }
                sh '''
                    set -eu
                    actual=$(git rev-parse HEAD)
                    test "$actual" = "$CI_REVISION"
                    if [ "$REVISION" != refs/heads/main ]; then
                        test "$actual" = "$REVISION"
                    fi
                    printf 'Building Git commit %s\n' "$actual"
                '''
            }
        }

        stage('Build and test') {
            steps {
                sh 'bash scripts/jenkins-ci.sh'
            }
        }
    }

    post {
        cleanup {
            deleteDir()
        }
    }
}
