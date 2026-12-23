// vars/autorePipeline.groovy
// Admin-controlled trusted Jenkins Shared Library for Autore DevSecOps CI/CD.

def call(Map config = [:]) {
    def appName = config.appName ?: 'autore-dummy'
    def appPort = config.appPort ?: 8000
    def deployPort = config.deployPort ?: 8081
    def deployName = config.deployName ?: appName
    def releaseEnvironment = config.releaseEnvironment ?: ''
    // Fail-closed: production hanya lewat job <app>-promote, dipicu API setelah approval
    // admin (release-promote.ts menolak status selain "disetujui"). Jenkinsfile dibaca dari
    // repo target, jadi pipeline build tidak boleh punya jalur deploy production sama sekali.
    if (releaseEnvironment == 'production') {
        throw new IllegalArgumentException(
            'Deploy production tidak diizinkan dari pipeline build; pakai job <app>-promote setelah release disetujui admin.')
    }
    // Job cabang (multibranch): build dari cabang BERHENTI sebelum push Nexus & deploy.
    // Cabang belum direview, jadi ia tidak boleh menyentuh staging/production, tidak
    // menulis status aplikasi (jangan sampai menimpa build main di dashboard), dan tidak
    // mengirim notifikasi rilis. env.BRANCH_NAME hanya diisi job multibranch; job
    // pipeline biasa (satu cabang tetap) tetap berjalan persis seperti sebelumnya.
    def namaCabang = (env.BRANCH_NAME ?: '').trim()
    def buildCabang = namaCabang && namaCabang != 'main'

    def dockerfileDir = config.dockerfileDir ?: '.'
    def sonarProjectKey = config.sonarProjectKey ?: (appName == 'autore-dummy' ? 'autore-cli' : appName)
    def sonarCreds = config.sonarCredentialsId ?: 'sonarqube-token'
    def nexusCreds = config.nexusCredentialsId ?: 'nexus-credentials'
    def telegramCreds = config.telegramCredentialsId ?: 'telegram-bot-token'
    def telegramChatId = config.telegramChatId ?: '5868902139'
    def nexusRegistry = config.nexusRegistry ?: '127.0.0.1:5000'
    def workspace = config.workspace ?: '/home/tugure/autore-workspace'
    def autoreBin = config.autoreBin ?: '/usr/local/bin/autore'
    // Status per-aplikasi hanya dicatat kalau Jenkinsfile menyebut appName.
    // Pipeline Autore sendiri memanggil `autorePipeline()` tanpa argumen; tanpa
    // penjaga ini ia akan mengaku sebagai aplikasi dan menggembungkan registry.
    def appReported = config.appName ?: ''
    // Path health milik aplikasi (Jenkinsfile mengirim healthPath). Default /health
    // supaya repo lama tetap jalan; app Spring bisa memakai /actuator/health.
    def healthEndpoint = releaseEnvironment ? (config.healthPath ?: '/health') : ''

    // Kutip satu argumen shell dengan aman: author/pesan commit bisa berisi spasi, <, >, dan apostrof.
    def q = { String v -> "'" + (v ?: '').replace("'", "'\\''") + "'" }

    // Lapor kemajuan ke dashboard lewat CLI (satu-satunya penulis kontrak status).
    // Best-effort: gangguan tulis dashboard tidak boleh menggagalkan pipeline keamanan.
    // Hanya preflight di stage 1 yang mem-fail-kan build (binary belum dipasang).
    def record = { Map m ->
        if (buildCabang) {
            // Tanpa tulisan ke dashboard-status.json: build cabang bukan rilis, dan
            // status aplikasi dipakai gerbang versi + panel pipeline.
            return 0
        }
        def parts = ["AUTORE_WORKSPACE=${q(workspace)}", autoreBin, 'pipeline', 'record', '--status', m.status]
        if (appReported) { parts += ['--app', q(appReported)] }
        if (m.reset) { parts << '--reset' }
        (m.stages ?: []).each { s -> parts += ['--stage', s] }
        if (m.commit) { parts += ['--commit', q(m.commit)] }
        if (m.author) { parts += ['--author', q(m.author)] }
        if (m.versi) { parts += ['--versi', q(m.versi)] }
        if (m.summary) { parts += ['--summary', q(m.summary)] }
        if (m.message) { parts += ['--message', q(m.message)] }
        (m.logs ?: []).each { l -> parts += ['--log', q(l)] }
        def cmd = parts.join(' ')
        def code = sh(script: cmd, returnStatus: true)
        if (code != 0) {
            echo "WARNING: dashboard record gagal (exit ${code}): ${cmd}"
        }
        return code
    }

    // Status hijau/merah di commit/PR GitHub (mirip "checks" Travis).
    // Best-effort: kredensial belum ada atau GitHub tak bisa dihubungi tidak
    // boleh menggagalkan pipeline; cukup satu baris INFO di log.
    def githubStatusCreds = config.githubStatusCredentialsId ?: 'github-status-token'
    def githubStatus = { String state, String description ->
        def gitUrl = (env.GIT_URL ?: env.GIT_URL_1 ?: '').toString().trim()
        if (!gitUrl) {
            gitUrl = sh(script: 'git remote get-url origin 2>/dev/null || true', returnStdout: true).trim()
        }
        // Tanpa variabel Matcher: CPS Jenkins gagal men-serialisasi Matcher
        // antar-step (NotSerializableException), cukup pakai split String.
        def repoSlug = ''
        def potong = gitUrl.split(/github\.com[:\/]/, 2)
        if (potong.length == 2) {
            def dua = potong[1].split('/')
            if (dua.length >= 2) {
                repoSlug = dua[0] + '/' + dua[1].replaceFirst(/\.git$/, '')
            }
        }
        if (!repoSlug) { return }
        def sha = (env.FULL_GIT_COMMIT ?: env.GIT_COMMIT ?: '').toString().trim()
        if (!(sha ==~ /[0-9a-f]{40}/)) { return }
        def ctx = "autore/${env.APP_NAME ?: appName}".toString()
        def desc = (description ?: '').toString().replaceAll(/["'\\\r\n]/, ' ').trim()
        if (desc.length() > 140) { desc = desc.substring(0, 140) }
        def target = (env.BUILD_URL ?: '').toString().replaceAll(/["'\\\r\n]/, ' ')
        def body = '{"state":"' + state + '","context":"' + ctx + '","description":"' + desc + '","target_url":"' + target + '"}'
        try {
            withCredentials([string(credentialsId: githubStatusCreds, variable: 'GH_STATUS_TOKEN')]) {
                def code = sh(script: """
                    set +x
                    curl -sS -o /dev/null -w '%{http_code}' --max-time 10 \\
                      -X POST "https://api.github.com/repos/${repoSlug}/statuses/${sha}" \\
                      -H "Authorization: Bearer \${GH_STATUS_TOKEN}" \\
                      -H "Accept: application/vnd.github+json" \\
                      -d '${body}'
                """, returnStdout: true).trim()
                if (code != '201') {
                    echo "WARNING: status GitHub gagal (HTTP ${code}) untuk ${ctx}"
                } else {
                    echo "GitHub status ${state} terkirim (${ctx}): ${desc}"
                }
            }
        } catch (Throwable t) {
            echo "INFO: status GitHub dilewati (${t})"
        }
    }

    pipeline {
        agent { label 'vps-runner-1' }

        options {
            timeout(time: 30, unit: 'MINUTES')
            disableConcurrentBuilds()
            buildDiscarder(logRotator(numToKeepStr: '30'))
        }

        environment {
            APP_NAME = "${appName}"
            APP_PORT = "${appPort}"
            DEPLOY_PORT = "${deployPort}"
            DEPLOY_NAME = "${deployName}"
            AUTORE_RELEASE_ENV = "${releaseEnvironment}"
            AUTORE_WORKSPACE = "${workspace}"
            AUTORE_BIN = "${autoreBin}"
            HEALTH_ENDPOINT = "${healthEndpoint}"
            DOCKERFILE_DIR = "${dockerfileDir}"
            SONAR_PROJECT_KEY = "${sonarProjectKey}"
            NEXUS_DOCKER_REGISTRY = "${nexusRegistry}"
        }

        stages {
            stage('1. Checkout & Audit Metadata') {
                steps {
                    script { env.FAILED_STAGE = '1. Checkout & Audit Metadata' }
                    script {
                        // Penanda [skip ci] (mirip Travis): lewati pipeline tanpa gagal.
                        // Dibaca dari pesan commit (subjek + badan).
                        def pesan = sh(script: 'git log -1 --pretty=%B 2>/dev/null || true', returnStdout: true).trim()
                        if (pesan ==~ /(?is).*\[(skip[ -]?ci|ci[ -]?skip|skip[ -]?travis|travis[ -]?skip|no[ -]?ci)\].*/) {
                            env.AUTORE_SKIP_CI = 'true'
                            echo 'SKIP-CI: commit memuat penanda skip — pipeline dilewati.'
                        }
                    }
                    sh 'rm -rf .security-gate-reason .verified-image-digest dist'
                    // Artefak stage 5 bukan kode proyek: gitleaks terbukti menandai berkas
                    // manifes .next sebagai secret (7 temuan), dan vendor 705 MB tidak perlu
                    // ditelusuri. Checkout bersih memang tidak punya berkas ini.
                    sh 'rm -rf web/node_modules web/apps/*/node_modules web/apps/*/tsconfig.tsbuildinfo web/apps/dashboard/.next web/apps/dashboard/.next-e2e web/apps/dashboard/test-results web/apps/dashboard/playwright-report web/test-results web/.env'
                    script {
                        // Script gate HANYA dari direktori yang dipasang admin (runner/setup-agent.sh).
                        // Repo yang dipindai tidak boleh menyediakan kode yang menentukan lulus/gagal.
                        def trusted = '/usr/local/lib/autore-ci'
                        def needed = ['ci-sonarqube-gate.sh', 'ci-sonarqube-app.sh', 'build-musl-release.sh',
                                      'ci-nexus-publish.sh', 'ci-deploy-by-digest.sh', 'notify-telegram.sh',
                                      'ci-web-tests.sh', 'ci-web-e2e.sh', 'ci-image-smoke.sh', 'ci-cek-versi.py']
                        def missing = needed.findAll { name ->
                            sh(script: "test -x '${trusted}/${name}' && echo yes || echo no", returnStdout: true).trim() != 'yes'
                        }
                        if (missing) {
                            error("Gate script tepercaya hilang: ${missing.join(', ')} (di ${trusted}). Jalankan runner/setup-agent.sh di runner; repo target tidak boleh menyediakan script gate.")
                        }
                    }
                    script {
                        // Binary lama = kegagalan konfigurasi, bukan gangguan dashboard: hentikan di sini
                        // dengan pesan perintah pasangnya, jangan jalan tanpa melaporkan status.
                        def okRecord = sh(script: "${autoreBin} pipeline record --help >/dev/null 2>&1", returnStatus: true)
                        if (okRecord != 0) {
                            error("${autoreBin} belum punya 'pipeline record'. Pasang binary baru: sudo install -m 0755 ~/Autore/cli/target/release/autore ${autoreBin}")
                        }
                    }
                    script {
                        // Identitas aplikasi ditentukan nama job Jenkins + ledger, BUKAN isi
                        // Jenkinsfile. Jenkinsfile dibaca dari repo target: kalau appName/deployPort
                        // di dalamnya dipercaya, satu repo bisa publish & deploy atas nama aplikasi
                        // lain. Mode warn: nilai Jenkinsfile hanya dicatat sebagai peringatan,
                        // build tidak digagalkan.
                        def idCmd = "AUTORE_WORKSPACE=${q(workspace)} ${autoreBin} pipeline identity --job ${q(env.JOB_NAME ?: '')} --json 2>/dev/null || true"
                        def idOut = sh(script: idCmd, returnStdout: true).trim()
                        def ambil = { String pola ->
                            def m = idOut =~ pola
                            m.find() ? m.group(1) : ''
                        }
                        def idApp = ambil(/"app"\s*:\s*"([a-z0-9][a-z0-9-]*)"/)
                        def idAppPort = ambil(/"appPort"\s*:\s*(\d+)/)
                        def idDeployPort = ambil(/"deployPort"\s*:\s*(\d+)/)
                        def idDeployName = ambil(/"deployName"\s*:\s*"([^"]*)"/)
                        def idRegistered = idOut.contains('"registered":true')

                        if (idRegistered && idApp) {
                            def jfApp = (config.appName ?: '').toString()
                            if (jfApp && jfApp != idApp) {
                                echo "WARNING: Jenkinsfile mengaku appName='${jfApp}', tetapi job '${env.JOB_NAME}' milik '${idApp}'. Memakai '${idApp}'."
                            }
                            def jfPort = (config.deployPort ?: '').toString()
                            if (jfPort && idDeployPort && jfPort != idDeployPort) {
                                echo "WARNING: Jenkinsfile mengaku deployPort=${jfPort}, tetapi ledger job '${env.JOB_NAME}' menyebut ${idDeployPort}. Memakai ${idDeployPort}."
                            }
                            appName = idApp
                            if (idAppPort) { appPort = idAppPort.toInteger() }
                            if (idDeployPort) { deployPort = idDeployPort.toInteger() }
                            deployName = idDeployName ?: idApp
                            appReported = idApp
                            env.APP_NAME = appName.toString()
                            env.APP_PORT = appPort.toString()
                            env.DEPLOY_PORT = deployPort.toString()
                            env.DEPLOY_NAME = deployName.toString()
                            if (!config.sonarProjectKey) {
                                env.SONAR_PROJECT_KEY = (appName == 'autore-dummy' ? 'autore-cli' : appName.toString())
                            }
                            echo "Identitas job '${env.JOB_NAME}': app=${appName} appPort=${appPort} deployPort=${deployPort}"
                        } else {
                            echo "INFO: job '${env.JOB_NAME}' tidak terdaftar di ledger; memakai nilai Jenkinsfile (mode warn)."
                        }
                    }
                    script {
                        def commit = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()
                        if (!(commit ==~ /^[0-9a-f]{40}$/)) {
                            error("GIT_COMMIT wajib berupa full 40-hex SHA (dilarang SHORT_SHA atau latest): '${commit}'")
                        }
                        env.FULL_GIT_COMMIT = commit
                        env.SHORT_SHA = commit.take(7)
                        env.IMAGE_TAG = "build-${BUILD_NUMBER}-commit-${commit}"
                        env.AUDIT_AUTHOR = sh(script: "git log -1 --pretty='%an <%ae>'", returnStdout: true).trim()
                        env.AUDIT_MESSAGE = sh(script: 'git log -1 --pretty=%s', returnStdout: true).trim()
                        env.AUDIT_CAUSES = currentBuild.getBuildCauses().collect { it.shortDescription }.join(', ')
                        env.IMMUTABLE_IMAGE_TAG = "${NEXUS_DOCKER_REGISTRY}/${APP_NAME}:build-${BUILD_NUMBER}-commit-${commit}"
                        echo "Target Image Tag: ${env.IMMUTABLE_IMAGE_TAG}"
                    }
                    script {
                        // Aplikasi baru belum punya kode: repo masih hanya berisi commit
                        // scaffold Autore. Dulu build seperti ini tetap jalan, menghasilkan
                        // image + staging + calon rilis yang meminta persetujuan padahal
                        // developer belum menulis apa pun. Sekarang seluruh gerbang
                        // dilewati sampai ada commit manusia (jumlah commit > 1).
                        // Subjek commit ikut dicek supaya clone dangkal (rev-list = 1)
                        // tidak mematikan build selamanya.
                        def jumlahCommit = sh(script: 'git rev-list --count HEAD', returnStdout: true).trim()
                        def subjek = env.AUDIT_MESSAGE ?: ''
                        if (jumlahCommit == '1' && subjek == 'chore: setup project for Jenkins CI/CD via Autore') {
                            env.AUTORE_SCAFFOLD_ONLY = 'true'
                            echo 'Repo masih berisi commit scaffold Autore — menunggu kode pertama. Build dilewati.'
                        }
                    }
                    script {
                        if (env.AUTORE_SKIP_CI != 'true' && env.AUTORE_SCAFFOLD_ONLY != 'true') {
                            record(status: 'running', reset: true, stages: ['checkout'],
                                   commit: env.FULL_GIT_COMMIT, author: env.AUDIT_AUTHOR,
                                   logs: ["[checkout] commit ${env.SHORT_SHA} ${env.AUDIT_MESSAGE}".toString()])
                            githubStatus('pending', "Autore #${env.BUILD_NUMBER}: pipeline berjalan (${env.SHORT_SHA ?: '-'})")
                        }
                    }
                }
            }

            stage('1b. Gerbang Versi Aplikasi') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script {
                        // Versi dibaca dari berkas versi aplikasi sendiri, lalu dibandingkan
                        // dengan versi build sukses terakhir untuk app yang sama (snapshot status).
                        def sebelum = ''
                        if (fileExists("${workspace}/dashboard-status.json")) {
                            sebelum = sh(script: 'python3 -c ' + q('''import json,os
p = os.environ["AUTORE_WORKSPACE"] + "/dashboard-status.json"
try:
    d = json.load(open(p))
except Exception:
    d = {}
nama = os.environ.get("APP_NAME", "")
print(next((a.get("versi", "") for a in d.get("applications", []) if a.get("name") == nama), ""))'''), returnStdout: true).trim()
                        }
                        def keluaran = sh(script: "AUTORE_VERSI_SEBELUM=${q(sebelum)} /usr/local/lib/autore-ci/ci-cek-versi.py", returnStdout: true).trim()
                        def ambilVersi = { String kunci ->
                            def m = keluaran =~ (kunci + /=([^\s]+)/)
                            m.find() ? m.group(1) : ''
                        }
                        env.VERSI_STATUS = ambilVersi('VERSI_STATUS')
                        env.VERSI_APP = ambilVersi('VERSI_APP')
                        env.VERSI_BERKAS = ambilVersi('VERSI_BERKAS')
                        // APP_VERSION dipakai tahap pasang/rilis; samakan dengan versi terbaca.
                        env.APP_VERSION = env.VERSI_APP
                        if (env.VERSI_STATUS == 'tiada') {
                            // Bukan pelanggaran: aplikasi tanpa berkas versi tidak punya angka
                            // untuk dibandingkan. Dinamai terang-terangan supaya tidak terbaca
                            // "lolos" — sama seperti gerbang SonarQube aplikasi.
                            env.GATE_VERSI = 'dilewati'
                            echo 'Gerbang versi dilewati: aplikasi belum punya berkas versi (package.json/pom.xml/pyproject.toml/Cargo.toml/*.csproj/VERSION).'
                        } else {
                            env.GATE_VERSI = 'jalan'
                            def dari = env.VERSI_STATUS == 'pertama' ? 'build pertama' : ('sebelumnya ' + sebelum)
                            def baris = "[versi] ${env.VERSI_APP} (${env.VERSI_STATUS}, ${dari}) dari ${env.VERSI_BERKAS}".toString()
                            echo baris
                            record(status: 'running', stages: ['versi'], versi: env.VERSI_APP, logs: [baris])
                        }
                    }
                }
            }

            stage('2. Autore Static Guard & Gitleaks') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '2. Autore Static Guard & Gitleaks' }
                    sh '/usr/local/bin/autore scan --path .'
                    script {
                        record(status: 'running', stages: ['scan'],
                               logs: ['[scan] static guard + Gitleaks lulus'.toString()])
                    }
                }
            }

            stage('3. Trivy Source & Config Scan') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '3. Trivy Source & Config Scan' }
                    sh '/usr/local/bin/autore scan --severity HIGH,CRITICAL --path .'
                }
            }

            stage('4. Clippy & SonarQube SAST Gate') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script {
                        // Gerbang Rust hanya untuk project Rust. Project non-Rust dilewati
                        // terang-terangan (bukan laporan dummy) supaya pipeline tidak gagal palsu.
                        if (fileExists('cli/Cargo.toml')) {
                            env.FAILED_STAGE = '4. Clippy & SonarQube SAST Gate'
                            withCredentials([string(credentialsId: sonarCreds, variable: 'SONAR_TOKEN')]) {
                                sh '/usr/local/lib/autore-ci/ci-sonarqube-gate.sh'
                            }
                        } else {
                            echo "Dilewati: cli/Cargo.toml tidak ada — project non-Rust, gerbang clippy/SonarQube Rust tidak berlaku."
                        }
                    }
                }
            }

            stage('4b. SonarQube SAST (aplikasi)') {
                // Kebalikan stage 4: repo aplikasi (Python/Node/Go/.NET) tidak punya
                // cli/Cargo.toml. Penjaga scaffold sengaja tetap seragam dengan stage lain
                // (dijaga tes kontrak), pemilihan Rust vs aplikasi dilakukan di dalam steps.
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script {
                        if (fileExists('cli/Cargo.toml')) {
                            echo 'Dilewati: repo Rust sudah dipindai stage 4 (Clippy & SonarQube Rust).'
                        } else {
                            env.FAILED_STAGE = '4b. SonarQube SAST (aplikasi)'
                            // Ditandai "jalan" SEBELUM skrip dipanggil: kalau skrip gagal, ringkasan
                            // harus menyebut gerbang ini berlaku (gagal), bukan "dilewati".
                            env.GATE_SONAR_APP = 'jalan'
                            withCredentials([string(credentialsId: sonarCreds, variable: 'SONAR_TOKEN')]) {
                                sh '/usr/local/lib/autore-ci/ci-sonarqube-app.sh'
                            }
                            // Stack belum didukung (mis. Java): skrip menulis .sonar-app-skip supaya
                            // ringkasan build menyebut "dilewati", bukan mengaku SonarQube lolos.
                            if (fileExists('.sonar-app-skip')) {
                                env.GATE_SONAR_APP = 'dilewati: ' + readFile('.sonar-app-skip').trim()
                            } else {
                                record(status: 'running', stages: ['sonar-app'],
                                       logs: ['[sonar-app] SonarQube aplikasi lulus ambang (bug, vulnerability, duplikasi)'.toString()])
                            }
                        }
                    }
                }
            }

            stage('5. Web Quality Gate (vitest, tsc, build)') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script {
                        // Gerbang web hanya untuk repo yang punya web/package.json.
                        // Project Python/Go/Java dilewati terang-terangan (bukan laporan
                        // dummy) supaya pipeline aplikasi non-web tidak gagal palsu.
                        if (fileExists('web/package.json')) {
                            env.FAILED_STAGE = '5. Web Quality Gate (vitest, tsc, build)'
                            sh '/usr/local/lib/autore-ci/ci-web-tests.sh'
                        } else {
                            echo "Dilewati: web/package.json tidak ada — project non-web, gerbang vitest/tsc/build tidak berlaku."
                        }
                    }
                }
            }

            stage('5.5 E2E Regression Gate (Playwright)') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script {
                        // Suite E2E hanya dimiliki dashboard Autore. Repo web lain
                        // (tanpa web/apps/dashboard) dilewati, bukan digagalkan.
                        if (fileExists('web/apps/dashboard/package.json')) {
                            env.FAILED_STAGE = '5.5 E2E Regression Gate (Playwright)'
                            // Artefak Playwright (trace, screenshot, report) harus
                            // terunggah walau stage gagal — di situlah bukti satu-
                            // satunya saat E2E merah di CI.
                            try {
                                sh '/usr/local/lib/autore-ci/ci-web-e2e.sh'
                            } finally {
                                archiveArtifacts artifacts: 'web/apps/dashboard/test-results/**,web/apps/dashboard/playwright-report/**',
                                                 allowEmptyArchive: true
                            }
                        } else {
                            echo "Dilewati: web/apps/dashboard/package.json tidak ada — suite E2E hanya untuk dashboard Autore."
                        }
                    }
                }
            }

            stage('6. Build Image & Static musl Binary') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '6. Build Image & Static musl Binary' }
                    sh """
                        target_dir="\${DOCKERFILE_DIR}"
                        if [ ! -f "\${target_dir}/Dockerfile" ] && [ -f "sandbox/dummy-app/Dockerfile" ]; then
                          target_dir="sandbox/dummy-app"
                        fi
                        # --pull: ambil base image terbaru dari registry (tag mengambang).
                        # --build-arg AUTORE_APT_REFRESH: nilai berubah tiap build, jadi
                        # cache layer `apt-get upgrade` batal dan tambalan OS benar-benar
                        # dijalankan. Cache layer lain (maven/pip) tetap dipakai.
                        docker build --pull \
                          --build-arg AUTORE_APT_REFRESH="${BUILD_NUMBER}" \
                          -t "${env.IMMUTABLE_IMAGE_TAG}" "\${target_dir}"

                        if [ -f "cli/Cargo.toml" ]; then
                          /usr/local/lib/autore-ci/build-musl-release.sh
                        else
                          echo 'Dilewati: bukan project Rust — tidak ada binary musl yang perlu dikompilasi (musl hanya untuk repo Autore CLI).'
                          mkdir -p dist
                        fi
                    """
                    script {
                        record(status: 'running', stages: ['build'],
                               logs: ["[build] image ${env.IMMUTABLE_IMAGE_TAG}".toString()])
                        githubStatus('pending', "Autore #${env.BUILD_NUMBER}: gerbang lolos, build image & deploy")
                    }
                }
            }

            stage('7. Trivy Final Image Scan & SBOM') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '7. Trivy Final Image Scan & SBOM' }
                    sh """
                        mkdir -p dist
                        /usr/local/bin/autore scan-image \
                          --image "${env.IMMUTABLE_IMAGE_TAG}" \
                          --severity HIGH,CRITICAL \
                          --sbom-output dist/sbom.cdx.json
                        if [ ! -f "dist/SHA256SUMS" ]; then
                          (cd dist && sha256sum sbom.cdx.json > SHA256SUMS)
                        fi
                        # SBOM dibaca dashboard dari artifact Jenkins
                        # (`dist/sbom.cdx.json` diarsipkan di bawah), bukan dari
                        # filesystem runner: build berjalan di runner dengan
                        # filesystem sendiri, jadi salinan apa pun ke jalur local
                        # tidak terbaca oleh proses API.
                    """
                    archiveArtifacts artifacts: 'dist/sbom.cdx.json', allowEmptyArchive: true
                    script {
                        // Image dibangun stage 6 dan didorong ke Nexus stage 9. Tanpa langkah
                        // ini, tidak ada satu pun gerbang yang benar-benar MENJALANKAN image:
                        // Dockerfile yang lupa menyalin berkas atau CMD yang salah membuat
                        // semua tes tetap hijau dan image tetap masuk registry. Jalankan
                        // container di port sementara, tunggu health, lalu matikan.
                        env.FAILED_STAGE = '7. Trivy Final Image Scan & SBOM'
                        // Nama sengaja berbeda dari appPort milik call(): scope Groovy
                        // menolak variabel lokal bernama sama, dan build #522 gagal
                        // kompilasi karena itu.
                        def smokeHealth = env.HEALTH_ENDPOINT ?: '/'
                        def smokeContainerPort = env.APP_PORT ?: '8000'
                        sh """
                            export CONTAINER_PORT="${smokeContainerPort}"
                            export HEALTH_ENDPOINT="${smokeHealth}"
                            export SMOKE_TIMEOUT="30"
                            /usr/local/lib/autore-ci/ci-image-smoke.sh "${env.IMMUTABLE_IMAGE_TAG}"
                        """
                        record(status: 'running', stages: ['build'],
                               logs: ["[smoke] image menjalankan ${smokeHealth} sehat".toString()])
                    }
                }
            }

            stage('8. Verify Checksums') {
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '8. Verify Checksums' }
                    sh 'cd dist && sha256sum -c SHA256SUMS'
                }
            }

            stage('9. Push to Nexus & Verify Remote Digest') {
                // Build cabang berhenti di tahap 8: tidak ada image yang dipush, tidak ada
                // staging/production yang disentuh, dan ledger rilis tetap bersih.
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && !buildCabang && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '9. Push to Nexus & Verify Remote Digest' }
                    withCredentials([usernamePassword(credentialsId: nexusCreds, usernameVariable: 'NEXUS_USER', passwordVariable: 'NEXUS_PASS')]) {
                        sh """
                            export APP_NAME="${APP_NAME}"
                            export BUILD_NUMBER="${BUILD_NUMBER}"
                            export GIT_COMMIT="${env.FULL_GIT_COMMIT}"
                            export NEXUS_DOCKER_REGISTRY="${NEXUS_DOCKER_REGISTRY}"
                            
                            /usr/local/lib/autore-ci/ci-nexus-publish.sh
                        """
                        script {
                            // Tag rilis v<versi> hanya saat versinya berubah (atau build pertama):
                            // nomor versi jadi alamat image yang bisa disebut — itulah cara menjawab
                            // "production sekarang versi berapa". Versi yang sama TIDAK menghasilkan
                            // tag rilis kedua: build ulang bukan rilis baru.
                            if ((env.VERSI_STATUS == 'naik' || env.VERSI_STATUS == 'pertama') && env.APP_VERSION) {
                                def rilisTag = "${NEXUS_DOCKER_REGISTRY}/${APP_NAME}:v${env.APP_VERSION}"
                                sh """
                                    set -e
                                    docker tag "${NEXUS_DOCKER_REGISTRY}/${APP_NAME}:build-${BUILD_NUMBER}-commit-${env.FULL_GIT_COMMIT}" "${rilisTag}"
                                    docker push "${rilisTag}"
                                """
                                echo "Tag rilis dibuat: ${rilisTag}"
                                record(status: 'running', stages: ['pasang'], versi: env.APP_VERSION,
                                       logs: ["[tag] ${rilisTag}".toString()])
                            } else {
                                echo "Tanpa tag rilis: versi ${env.VERSI_STATUS ?: 'tidak diketahui'} (${env.VERSI_APP ?: 'tanpa versi'})"
                            }
                        }
                    }
                    script {
                        record(status: 'running', stages: ['pasang'],
                               logs: ["[push] Nexus ${env.IMMUTABLE_IMAGE_TAG}".toString()])
                    }
                }
            }

            stage('10. Deploy by Verified Digest') {
                // Build cabang berhenti di tahap 8: tidak ada image yang dipush, tidak ada
                // staging/production yang disentuh, dan ledger rilis tetap bersih.
                when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true' && !buildCabang && env.AUTORE_SKIP_CI != 'true' } }
                steps {
                    script { env.FAILED_STAGE = '10. Deploy by Verified Digest' }
                    sh '''
                        verified_digest="$(cat .verified-image-digest)"
                        deploy_cmd="/usr/local/lib/autore-ci/ci-deploy-by-digest.sh"
                        # Nama app wajib ikut: penjaga port mencocokkan port dengan
                        # ledger memakai nama ini, bukan nama default skrip.
                        export APP_NAME="${APP_NAME}"
                        export CONTAINER_PORT="${APP_PORT}"
                        export DEPLOY_PORT="${DEPLOY_PORT}"
                        export ACTIVE_CONTAINER_NAME="${DEPLOY_NAME}"
                        export CANDIDATE_CONTAINER_NAME="${DEPLOY_NAME}-candidate"
                        export RESULT_JSON="${WORKSPACE}/.deploy-result.json"
                        set +e
                        "${deploy_cmd}" "${verified_digest}"
                        deploy_code=$?
                        set -e
                        if [ -n "${AUTORE_RELEASE_ENV}" ] && [ -f "${RESULT_JSON}" ]; then
                          "${AUTORE_BIN}" release record \
                            --from-deploy-result "${RESULT_JSON}" \
                            --app "${APP_NAME}" \
                            --environment "${AUTORE_RELEASE_ENV}" \
                            --build "${BUILD_NUMBER}" \
                            --commit "${FULL_GIT_COMMIT}" \
                            --commit-subject "${AUDIT_MESSAGE}" \
                            --branch "${GIT_BRANCH}" \
                            --repo-url "${GIT_URL}" \
                            --actor "${AUDIT_AUTHOR}" \
                            --versi "${APP_VERSION}" \
                            --request-id "build-${BUILD_NUMBER}" >/dev/null
                        fi
                        exit "${deploy_code}"
                    '''
                    script {
                        def verified = sh(script: 'cat .verified-image-digest', returnStdout: true).trim()
                        record(status: 'running', stages: ['periksa'],
                               logs: ["[deploy] digest ${verified}".toString()])
                    }
                }
            }
        }

        post {
            always {
                script {
                    if (env.AUTORE_SKIP_CI == 'true') {
                        currentBuild.result = 'NOT_BUILT'
                        echo "POST-ALWAYS: pipeline dilewati karena penanda [skip ci] di commit (${env.SHORT_SHA ?: '-'})."
                    } else if (buildCabang) {
                        echo "POST-ALWAYS: build cabang '${namaCabang}' selesai (${currentBuild.currentResult}) — tanpa push Nexus, tanpa deploy, tanpa status aplikasi."
                        def stCabang = (currentBuild.currentResult == 'SUCCESS') ? 'success' : 'failure'
                        githubStatus(stCabang, "Autore #${env.BUILD_NUMBER} cabang ${namaCabang}: ${currentBuild.currentResult}")
                    } else if (env.AUTORE_SCAFFOLD_ONLY == 'true') {
                        // Aplikasi baru tanpa kode: jangan tandai gagal dan jangan lapor
                        // apa pun ke dashboard. Panel aplikasi tetap "Menunggu kode
                        // pertama" karena tidak ada rilis yang dibuat.
                        currentBuild.result = 'NOT_BUILT'
                        echo "POST-ALWAYS: repo masih scaffold (${env.SHORT_SHA ?: '-'}) — build dilewati, tidak ada rilis dibuat."
                    } else {
                        // Hasil akhir: `passed` atau `failed` + sebabnya. Tahap gagal dicatat sejak stage 1.
                        def verified = sh(script: 'cat .verified-image-digest 2>/dev/null || true', returnStdout: true).trim()
                        // Jejak eksplisit: blok ini yang menutup status pipeline di dashboard.
                        // Tanpa baris ini, status "running" yang nyangkut tidak bisa dibedakan
                        // antara blok tak jalan dan penulisan yang gagal (record = best-effort).
                        echo "POST-ALWAYS: result=${currentBuild.currentResult}, digest=${verified ?: '(kosong)'}, stage-gagal=${env.FAILED_STAGE ?: '-'}"
                        // Ringkasan gerbang dihitung dari gerbang yang BENAR-BENAR jalan.
                        // Dulu angka "9/9" hardcode, jadi build aplikasi non-Rust mengaku lolos
                        // SonarQube padahal stage itu di-skip. Gerbang yang di-skip kini dinamai.
                        def gerbang = ['Static Guard', 'Gitleaks', 'Trivy FS', 'Trivy Image', 'SBOM',
                                       'SHA256', 'Nexus ALLOW_ONCE', 'Digest']
                        def dilewati = []
                        if (fileExists('cli/Cargo.toml')) {
                            gerbang << 'SonarQube (Rust)'
                        } else if ((env.GATE_SONAR_APP ?: '') == 'jalan') {
                            gerbang << 'SonarQube (aplikasi)'
                        } else {
                            dilewati << "SonarQube (${env.GATE_SONAR_APP ?: 'tidak didukung'})"
                        }
                        if (!fileExists('cli/Cargo.toml')) {
                            dilewati << 'Clippy musl (hanya repo Rust)'
                        }
                        if (!fileExists('web/package.json')) {
                            dilewati << 'Web Quality (tanpa frontend)'
                        }
                        def ringkas = "${gerbang.size()}/${gerbang.size()} gerbang berlaku lolos · digest ${verified}"
                        // Versi masuk ringkasan supaya dashboard & notifikasi menjawab "versi berapa"
                        // tanpa membuka ledger; gerbang yang dilewati dinamai, bukan disembunyikan.
                        if (env.VERSI_STATUS && env.VERSI_STATUS != 'tiada') {
                            ringkas = "${ringkas} · versi ${env.VERSI_APP} (${env.VERSI_STATUS})"
                        } else {
                            ringkas = "${ringkas} · versi tidak dideklarasikan"
                        }
                        if (dilewati) {
                            ringkas = "${ringkas} · dilewati: ${dilewati.join('; ')}"
                        }
                        def kode
                        if (currentBuild.currentResult == 'SUCCESS') {
                            kode = record(status: 'passed',
                                          summary: ringkas.toString(),
                                          versi: env.VERSI_APP,
                                          logs: ["[done] build #${BUILD_NUMBER} SUCCESS".toString()])
                        } else {
                            kode = record(status: 'failed',
                                          message: "Gagal di tahap: ${env.FAILED_STAGE ?: 'tidak diketahui'}".toString(),
                                          logs: ["[done] build #${BUILD_NUMBER} ${currentBuild.currentResult}".toString()])
                            if (releaseEnvironment) {
                                def releaseKode = sh(
                                    script: "AUTORE_WORKSPACE=${q(workspace)} ${autoreBin} release record --event build_failed --app ${q(appName)} --environment ${q(releaseEnvironment)} --build ${BUILD_NUMBER} --commit ${q(env.FULL_GIT_COMMIT ?: '')} --commit-subject ${q(env.AUDIT_MESSAGE ?: '')} --branch ${q(env.GIT_BRANCH ?: '')} --repo-url ${q(env.GIT_URL ?: '')} --actor ${q(env.AUDIT_AUTHOR ?: '')} --versi ${q(env.VERSI_APP ?: '')} --error ${q(env.FAILED_STAGE ?: 'pipeline gagal')}",
                                    returnStatus: true
                                )
                                if (releaseKode != 0) {
                                    echo "WARNING: release record build_failed exit ${releaseKode}"
                                }
                            }
                        }
                        echo "POST-ALWAYS: record status akhir ditulis, exit=${kode}"
                        def stAkhir = (currentBuild.currentResult == 'SUCCESS') ? 'success' : 'failure'
                        def dsAkhir = (stAkhir == 'success')
                            ? "Autore #${env.BUILD_NUMBER}: lolos (${env.VERSI_APP ?: 'tanpa versi'})"
                            : "Autore #${env.BUILD_NUMBER}: gagal di ${env.FAILED_STAGE ?: 'tahap tak diketahui'}"
                        githubStatus(stAkhir, dsAkhir)
                        withCredentials([string(credentialsId: telegramCreds, variable: 'TELEGRAM_BOT_TOKEN')]) {
                            sh """
                                export TELEGRAM_CHAT_ID="${telegramChatId}"
                                export APP_NAME="${APP_NAME}"
                                export GATE_RINGKAS="${ringkas}"
                                export BUILD_STATUS="${currentBuild.currentResult}"
                                /usr/local/lib/autore-ci/notify-telegram.sh || true
                            """
                        }
                    }
                    // Ruang kerja dibersihkan setiap build selesai. Dulu tidak pernah,
                    // jadi workspace (target cargo, node_modules) menumpuk ~3G di VPS
                    // tanpa ada yang membuang. Workspace turunan Jenkins tetap milik
                    // build yang sama, jadi tidak ada hasil build yang dihapus di sini.
                    cleanWs()
                }
            }
        }
    }
}
