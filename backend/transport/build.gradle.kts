plugins {
    `java-library`
}

dependencies {
    implementation(project(":shared"))
    api(platform(libs.spring.boot.bom))
    api("tools.jackson.core:jackson-databind")
    implementation(libs.spring.boot.jdbc)
    implementation(libs.spring.boot.webmvc)

    testImplementation(libs.spring.boot.test)
    testImplementation(libs.flyway.core)
    testImplementation(libs.flyway.postgresql)
    testImplementation(libs.testcontainers.postgresql)
    testImplementation(libs.swagger.validator.core)
    testRuntimeOnly(libs.postgresql.jdbc)
    testRuntimeOnly(libs.junit.platform.launcher)
}

tasks.test {
    val contractsDirectory = rootProject.layout.projectDirectory.dir("../contracts")
    inputs.dir(contractsDirectory)
    systemProperty("tourist.contracts.dir", contractsDirectory.asFile.absolutePath)
}
