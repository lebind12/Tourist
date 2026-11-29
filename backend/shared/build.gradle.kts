plugins {
    `java-library`
}

dependencies {
    api(libs.nimbus.jose.jwt)
    implementation(platform(libs.spring.boot.bom))
    implementation("tools.jackson.core:jackson-databind")
    implementation("org.springframework:spring-web")
    testImplementation(platform(libs.spring.boot.bom))
    testImplementation(libs.junit.jupiter)
    testRuntimeOnly(libs.junit.platform.launcher)
}
