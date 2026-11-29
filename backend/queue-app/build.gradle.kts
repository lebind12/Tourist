plugins {
    java
    alias(libs.plugins.spring.boot)
}

dependencies {
    implementation(project(":shared"))

    implementation(platform(libs.spring.boot.bom))
    implementation(libs.spring.boot.actuator)
    implementation(libs.spring.boot.webflux)
    implementation(libs.spring.boot.redis.reactive)

    testImplementation(libs.spring.boot.test)
    testImplementation(libs.testcontainers.core)
    testImplementation(libs.testcontainers.kafka)
    testImplementation(libs.kafka.clients)
    testImplementation(libs.swagger.validator.core)
    testImplementation(libs.blockhound)
    testRuntimeOnly(libs.junit.platform.launcher)
}

tasks.test {
    jvmArgs("-XX:+AllowRedefinitionToAddDeleteMethods", "-XX:+EnableDynamicAgentLoading")
    val contractsDirectory = rootProject.layout.projectDirectory.dir("../contracts")
    inputs.dir(contractsDirectory)
    systemProperty("tourist.contracts.dir", contractsDirectory.asFile.absolutePath)
}
