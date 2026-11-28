plugins {
    `java-library`
}

dependencies {
    implementation(project(":shared"))
    implementation(platform(libs.spring.boot.bom))
    implementation(libs.spring.boot.webmvc)
    implementation(libs.spring.boot.jdbc)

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
