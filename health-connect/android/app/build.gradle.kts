import java.net.URI

plugins { id("com.android.application") version "9.2.1" }
// Set -PcaptureEndpoint=https://your-private-host:9444/ at build time.
// This is an origin, never an upload credential. A default build cannot pair.
val endpoint = providers.gradleProperty("captureEndpoint").orElse("https://unconfigured.invalid/").get()
require(Regex("https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/").matches(endpoint)) {
    "captureEndpoint must be an HTTPS origin with a trailing slash"
}
val receiverUri = URI(endpoint)
require(receiverUri.host != null && (receiverUri.port == -1 || receiverUri.port in 1..65535))
android {
    buildFeatures { buildConfig = true }
    namespace = "com.raccoon.health"
    compileSdk = 37
    defaultConfig {
        buildConfigField("String", "RECEIVER_URL", "\"$endpoint\"")
        applicationId = "com.raccoon.capture"
        minSdk = 28
        targetSdk = 36
        versionCode = 5
        versionName = "0.3.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
dependencies {
    implementation(project(":core"))
    implementation("androidx.health.connect:connect-client:1.1.0-alpha12")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.work:work-runtime-ktx:2.10.1")
}
