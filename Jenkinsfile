pipeline {
    agent { label 'built-in' }

    options {
        disableConcurrentBuilds()
        skipDefaultCheckout()
        buildDiscarder(logRotator(numToKeepStr: '20'))
        timeout(time: 45, unit: 'MINUTES')
    }

    parameters {
        choice(name: 'ACTION', choices: ['check', 'deploy-all', 'deploy-frontend', 'deploy-backend'], description: 'Select check to inspect production without publishing.')
    }

    stages {
        stage('Production workflow') {
            steps {
                withCredentials([sshUserPrivateKey(credentialsId: 'engagement-netzero-deploy', keyFileVariable: 'DEPLOY_KEY')]) {
                    withEnv(["DEPLOY_ACTION=${params.ACTION ?: 'check'}"]) {
                        sh(label: 'Run netzero deployment entry point', script: '''
                            set -eu
                            ssh -n -F "$JENKINS_HOME/engagement-ssh-config" -i "$DEPLOY_KEY" engagement-production "$DEPLOY_ACTION"
                        ''')
                    }
                }
            }
        }
    }
}
