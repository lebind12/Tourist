plugins {
    `java-library`
}

dependencies {
    implementation(project(":shared"))
    implementation(project(":lodging"))
    implementation(project(":transport"))
    implementation(platform(libs.spring.boot.bom))
    implementation(libs.spring.boot.jdbc)
    implementation(libs.spring.boot.webmvc)
    implementation(libs.spring.security.crypto)
    implementation(libs.postgresql.jdbc)
    implementation(libs.nimbus.jose.jwt)
    implementation(libs.bouncycastle.provider)
    implementation(libs.micrometer.core)
}
