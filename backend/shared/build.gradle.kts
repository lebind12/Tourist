plugins {
    `java-library`
}

dependencies {
    api(libs.nimbus.jose.jwt)
    api(platform(libs.spring.boot.bom))
    api(libs.jackson.databind)
    implementation("org.springframework:spring-web")
    implementation(libs.kafka.clients)
    implementation(libs.opentelemetry.api)
    testImplementation(libs.postgresql.jdbc)
    testImplementation(libs.testcontainers.postgresql)
    testImplementation(libs.testcontainers.kafka)
    testImplementation(libs.junit.jupiter)
    testRuntimeOnly(libs.junit.platform.launcher)
}
