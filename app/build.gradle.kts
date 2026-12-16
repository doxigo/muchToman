import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Properties

plugins {
    // AGP 9 brings its own Kotlin support; applying kotlin-android on top is an error now.
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    // Room's annotation processor. The first processor in this build, so it is also the first
    // time KSP is applied at all.
    alias(libs.plugins.ksp)
}

// The generated schema JSON is committed. It is what makes a Room migration testable rather
// than something you find out about on someone's phone, and durable.db is the database that
// must never be dropped and rebuilt.
ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
}

android {
    namespace = "com.doxigo.muchtoman"
    // 37.1, not 37.0: Compose 1.13 (BOM 2026.11.01) refuses to build against anything older. Only
    // what the app may compile against moves; targetSdk, the behaviour it opts into, stays 37.
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.doxigo.muchtoman"
        minSdk = 24
        targetSdk = 37
        // CI passes these from the git tag. A local build names the tag it was built after, so the
        // dev build reads «1.4.2-dev» rather than a placeholder; 1.0 only where git cannot say.
        versionCode = providers.gradleProperty("muchtoman.versionCode").orNull?.toInt() ?: 1
        versionName = providers.gradleProperty("muchtoman.versionName").orNull
            ?: runCatching {
                providers.exec {
                    commandLine("git", "describe", "--tags", "--abbrev=0", "--match", "v*")
                    isIgnoreExitValue = true
                }.standardOutput.asText.get().trim().removePrefix("v")
            }.getOrNull()?.ifBlank { null }
            ?: "1.0"
        // The on-device smoke suite under src/androidTest (plan 008) — plain JUnit4 on the
        // stock runner; no custom runner exists and none is needed.
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("boolean", "LITE", "false")
        // The edition Bazaar and Myket carry — see the `store` flavour below.
        buildConfigField("boolean", "STORE", "false")
        // Whether a launch extra may invent a household's year of transactions (MainActivity's
        // readDemo). False everywhere but the `dev` build type below — including in `debug`, which
        // is the released app with a debugger on it and shares its data. A constant, so R8 drops
        // [demoLedger] and everything that calls it out of the release APK entirely rather than
        // shipping it switched off.
        buildConfigField("boolean", "DEMO", "false")
    }

    // Two editions out of one source tree. `lite` is the app as it shipped through v1.0.4 —
    // دارایی and nothing else — kept alive for someone who only wants to know what their gold is
    // worth and has no household to run.
    //
    // A second repository was the obvious way to do this and is the wrong one: the SMS parsing,
    // the bank catalogue and the widget are the same code in both, so every detection fix would
    // land twice for the rest of the app's life and the two copies would drift on the third one
    // somebody forgot. Here the difference is a single boolean, read in exactly one place
    // ([tabs]).
    //
    // ponytail: the lite APK carries the ledger code it never shows, so "lite" is fewer screens
    // and not a smaller download. Splitting the sources per flavour would fix that and would
    // mean two copies of Ui.kt, which is the drift this whole arrangement exists to avoid.
    flavorDimensions += "edition"
    productFlavors {
        create("full") {
            isDefault = true
            // Deliberately no applicationIdSuffix: this keeps the released package, so the
            // phones already on v1.0.4 upgrade in place and DurableDb migrates 1→6 under them.
            // Their hand-typed balances and every category they ever confirmed survive.
        }
        create("lite") {
            applicationIdSuffix = ".lite"
            versionNameSuffix = "-lite"
            buildConfigField("boolean", "LITE", "true")
            // src/lite/res overrides the app name, for the same reason src/dev/res does: the two
            // can be installed side by side and have to be tellable apart on the launcher.
        }
        create("store") {
            // `full` as Bazaar and Myket carry it, same package and key, so either updates the
            // other in place. Bazaar's rules take currency, gold and coin prices from official
            // sources only, so this one reads the Worker's /rates/official (androidComponents
            // below), credits those sources in تنظیمات, and never offers the GitHub APK, which
            // reads other prices. Nothing else may differ: no suffix, because the version name is
            // what the store prints.
            buildConfigField("boolean", "STORE", "true")
        }
    }

    // Release signing. Create keystore.properties yourself (see DEVELOPMENT.md § Signing setup) — it is gitignored
    // and never read by anything but this block. Without it the release build is simply
    // left unsigned rather than silently falling back to the debug key.
    val keystoreProps = rootProject.file("keystore.properties").takeIf { it.exists() }?.let {
        Properties().apply { it.inputStream().use(::load) }
    }

    signingConfigs {
        if (keystoreProps != null) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    // Where the app gets its prices — the deployed Worker for both builds, so a debug install
    // is the shipped app with the debugger attached rather than a second environment to keep
    // in your head. A local Worker is the thing you opt into:
    //   ./gradlew installFullDebug -Pmuchtoman.ratesUrl=http://10.0.2.2:8787/rates   # emulator
    //   adb reverse tcp:8787 tcp:8787 && ./gradlew installFullDev \
    //       -Pmuchtoman.ratesUrl=http://localhost:8787/rates                        # phone
    // Defaulting debug to 10.0.2.2 was the older way round, and it failed silently on a real
    // phone: prices kept showing (they are cached) while every wallet lookup timed out.
    // Not the workers.dev address the Worker also answers on: that whole domain is
    // DNS-filtered inside Iran — resolved to the 10.10.34.36 sinkhole — which is where most
    // of the people this app is for are. It failed in the least legible way possible: the
    // fixed assets still listed themselves because their catalogue is compiled in, while
    // رمزارز lost its prices *and* its entire section, since the coin list is the one part
    // of the catalogue that arrives over the network. It read as "this app has no crypto".
    val ratesUrl = providers.gradleProperty("muchtoman.ratesUrl")
        .getOrElse("https://rates.muchtoman.com/rates")

    // Where the household ledger syncs. Same override shape as ratesUrl above, for the same
    // reason: pointing a dev install at a local Worker must be a flag rather than an edit.
    //   cd sync && pnpm exec wrangler dev --port 8788
    //   adb reverse tcp:8788 tcp:8788
    //   ./gradlew installFullDev -Pmuchtoman.syncUrl=http://localhost:8788
    val syncUrl = providers.gradleProperty("muchtoman.syncUrl")
        .getOrElse("https://sync.muchtoman.com")

    buildTypes {
        debug {
            // Same key as release so a debug install replaces the released app in place:
            // data and all, instead of demanding an uninstall. Its version code still has to
            // be at least the installed release's, so pass muchtoman.versionCode when using this
            // upgrade-test path. CI has no keystore.properties, so its debug builds keep the
            // default debug key.
            if (keystoreProps != null) signingConfig = signingConfigs.getByName("release")
            buildConfigField("String", "RATES_URL", "\"$ratesUrl\"")
            buildConfigField("String", "SYNC_URL", "\"$syncUrl\"")
        }
        // A second app on the same phone — its own icon, its own data — so new features are
        // tried out beside the app she actually uses, never on top of it.
        create("dev") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
            // src/dev/res overrides the app name so the two icons can be told apart.
            buildConfigField("String", "RATES_URL", "\"$ratesUrl\"")
            buildConfigField("String", "SYNC_URL", "\"$syncUrl\"")
            // The one build that may make up money. It is a separate app with its own database,
            // so invented transactions can never land in the ledger she actually keeps.
            buildConfigField("boolean", "DEMO", "true")
        }
        release {
            buildConfigField("String", "RATES_URL", "\"$ratesUrl\"")
            buildConfigField("String", "SYNC_URL", "\"$syncUrl\"")
            if (keystoreProps != null) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests {
            // Robolectric drives the durable migrations on the JVM; the committed schema JSON
            // rides in as test assets so MigrationTestHelper can rebuild each old version.
            isIncludeAndroidResources = true
        }
    }

    // The launcher shortcuts are the full edition's, read from where that keeps them.
    sourceSets.getByName("store") {
        manifest.srcFile("src/full/AndroidManifest.xml")
        res.directories.add("src/full/res")
    }
    sourceSets.maybeCreate("storeDev").res.directories.add("src/fullDev/res")

    sourceSets.getByName("test") {
        assets.srcDir("schemas")
        resources.srcDir("schemas")
    }
}

// The PWA compatibility test reads this synthetic export even on a Gradle cache hit.
if (providers.environmentVariable("MT_TRANSFER_TEST").orNull == "1") {
    val transferFile = layout.buildDirectory.file("interop/transfer.mtbak")
    tasks.withType<Test>().configureEach {
        if (name == "testFullDebugUnitTest") outputs.file(transferFile)
    }
}

androidComponents {
    // A build type's field outranks a flavour's, and RATES_URL is set per build type, so the store
    // edition's path goes on per variant. Only prices have a second feed; the app builds every
    // other address (wallets, cars, crash reports) from this one's origin.
    onVariants(selector().withFlavor("edition" to "store")) { variant ->
        val base = providers.gradleProperty("muchtoman.ratesUrl").getOrElse("https://rates.muchtoman.com/rates")
        variant.buildConfigFields?.put(
            "RATES_URL",
            com.android.build.api.variant.BuildConfigField("String", "\"$base/official\"", null),
        )
    }
    onVariants(selector().withBuildType("dev")) { variant ->
        // The dev package never becomes a Play/release package. A stable high code lets every
        // local build update the existing dev install without tying it to release CI run numbers.
        variant.outputs.forEach { it.versionCode.set(2_000_000_000) }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.biometric)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)
    implementation(libs.zxing.core)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.core)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.androidx.room.testing)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.robolectric)

    // The instrumented UI smoke suite (src/androidTest). The BOM is declared again for this
    // configuration because androidTest resolves its own graph — without it, ui-test-junit4
    // would float free of the Compose version the app itself is built against.
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.junit)
    // Lets createAndroidComposeRule regain control of a debug-variant activity under test.
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
