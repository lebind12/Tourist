plugins {
    java
    alias(libs.plugins.spring.boot)
}

dependencies {
    implementation(project(":lodging"))
    implementation(project(":transport"))
    implementation(project(":member"))
    implementation(project(":shared"))

    implementation(platform(libs.spring.boot.bom))
    implementation(libs.spring.boot.actuator)
    implementation(libs.spring.boot.webmvc)

    testImplementation(libs.spring.boot.test)
    testImplementation("com.tngtech.archunit:archunit-junit6:1.5.1")
    testRuntimeOnly(libs.junit.platform.launcher)
}
