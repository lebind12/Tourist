# syntax=docker/dockerfile:1
FROM eclipse-temurin:21-jdk-jammy AS build
WORKDIR /src
COPY . .
ARG APP
RUN --mount=type=cache,target=/root/.gradle,sharing=locked \
    ./gradlew --no-daemon ":${APP}:bootJar" && \
    cp "${APP}/build/libs/${APP}.jar" application.jar && \
    java -Djarmode=tools -jar application.jar extract --layers --destination /layers

FROM eclipse-temurin:21-jre-jammy
WORKDIR /app
ADD --chmod=0444 --checksum=sha256:da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d \
    https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/download/v2.34.0/opentelemetry-javaagent.jar \
    /opt/opentelemetry-javaagent.jar
COPY --from=build /layers/dependencies/ ./
COPY --from=build /layers/spring-boot-loader/ ./
COPY --from=build /layers/snapshot-dependencies/ ./
COPY --from=build /layers/application/ ./
USER 10001:10001
EXPOSE 8080 8081
ENTRYPOINT ["java", "-javaagent:/opt/opentelemetry-javaagent.jar", "-jar", "application.jar"]
