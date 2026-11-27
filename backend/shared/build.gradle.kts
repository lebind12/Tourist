plugins {
    `java-library`
}

dependencies {
    api(libs.nimbus.jose.jwt)
    testImplementation(platform(libs.spring.boot.bom))
    testImplementation(libs.junit.jupiter)
    testRuntimeOnly(libs.junit.platform.launcher)
}
