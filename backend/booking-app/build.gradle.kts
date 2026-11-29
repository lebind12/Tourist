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
    implementation(libs.spring.boot.jdbc)
    implementation(libs.flyway.core)
    implementation(libs.flyway.postgresql)
    runtimeOnly(libs.postgresql.jdbc)

    testImplementation(libs.spring.boot.test)
    testImplementation(libs.nimbus.jose.jwt)
    testImplementation(libs.bouncycastle.provider)
    testImplementation(libs.archunit.junit)
    testImplementation(libs.testcontainers.postgresql)
    testImplementation(libs.testcontainers.kafka)
    testImplementation(libs.kafka.clients)
    testImplementation(libs.swagger.validator.mockmvc)
    testImplementation(libs.wiremock.standalone)
    testRuntimeOnly(libs.junit.platform.launcher)
}

tasks.test {
    val contractsDirectory = rootProject.layout.projectDirectory.dir("../contracts")
    val sampleDirectory = rootProject.layout.projectDirectory.dir("../collector/sample")
    inputs.dir(contractsDirectory).optional()
    inputs.dir(sampleDirectory)
    systemProperty("tourist.contracts.dir", contractsDirectory.asFile.absolutePath)
    systemProperty("tourist.sample.dir", sampleDirectory.asFile.absolutePath)
}

tasks.processTestResources {
    from(rootProject.layout.projectDirectory.file("../deploy/local/initdb/01-roles.sql")) {
        into("postgres-init")
    }
}
