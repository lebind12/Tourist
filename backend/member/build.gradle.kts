plugins {
    `java-library`
}

dependencies {
    implementation(project(":shared"))
    implementation(platform(libs.spring.boot.bom))
    implementation(libs.spring.boot.jdbc)
    implementation(libs.spring.security.crypto)
    implementation(libs.postgresql.jdbc)
}
