package dev.tourist.booking;

import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import dev.tourist.lodging.internal.BoundaryViolationFixture;
import org.junit.jupiter.api.Test;

import static com.tngtech.archunit.base.DescribedPredicate.not;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAnyPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.junit.jupiter.api.Assertions.assertTrue;

@AnalyzeClasses(packages = "dev.tourist", importOptions = ImportOption.DoNotIncludeTests.class)
class ModuleBoundaryTest {

    @ArchTest
    static final ArchRule lodging_uses_only_api_of_others =
            onlyUsesOtherModulesApi("lodging", "transport", "member").allowEmptyShould(true);

    @ArchTest
    static final ArchRule transport_uses_only_api_of_others =
            onlyUsesOtherModulesApi("transport", "lodging", "member").allowEmptyShould(true);

    @ArchTest
    static final ArchRule member_uses_only_api_of_others =
            onlyUsesOtherModulesApi("member", "lodging", "transport");

    @Test
    void fixtureViolationIsDetected() {
        var fixture = new ClassFileImporter().importClasses(BoundaryViolationFixture.class);
        var result = lodging_uses_only_api_of_others.evaluate(fixture);

        assertTrue(result.hasViolation(), () -> result.getFailureReport().toString());
    }

    private static ArchRule onlyUsesOtherModulesApi(String source, String firstTarget, String secondTarget) {
        String firstPackage = "dev.tourist." + firstTarget;
        String secondPackage = "dev.tourist." + secondTarget;

        return noClasses().that().resideInAPackage("dev.tourist." + source + "..")
                .should().dependOnClassesThat(
                        resideInAnyPackage(firstPackage + "..", secondPackage + "..")
                                .and(not(resideInAnyPackage(firstPackage + ".api..", secondPackage + ".api.."))));
    }
}
