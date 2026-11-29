plugins {
    `java-library`
}

dependencies {
    implementation(project(":shared"))
    api(platform(libs.spring.boot.bom))
    api("tools.jackson.core:jackson-databind")
    implementation(libs.spring.boot.jdbc)
    implementation(libs.spring.boot.webmvc)
}
