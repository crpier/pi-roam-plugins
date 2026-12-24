pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
rootProject.name = "raccoon-health-sync"
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
include(":app", ":core")
