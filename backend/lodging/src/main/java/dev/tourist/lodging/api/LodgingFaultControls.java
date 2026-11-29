package dev.tourist.lodging.api;

import java.util.concurrent.atomic.AtomicReference;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class LodgingFaultControls {
    private final AtomicReference<Settings> settings;

    public LodgingFaultControls(
            @Value("${tourist.lodging.fault.approval-delay-seconds:0}") int delay,
            @Value("${tourist.lodging.fault.drop-approval-response:false}") boolean drop,
            @Value("${tourist.lodging.fault.disable-admission-limit:false}") boolean disable) {
        settings = new AtomicReference<>(new Settings(delay, drop, disable));
    }

    public Settings current() { return settings.get(); }

    public Settings configure(Integer delay, Boolean drop, Boolean disable) {
        return settings.updateAndGet(current -> new Settings(
                delay == null ? current.approvalDelaySeconds() : delay,
                drop == null ? current.dropApprovalResponse() : drop,
                disable == null ? current.disableAdmissionLimit() : disable));
    }

    public record Settings(int approvalDelaySeconds, boolean dropApprovalResponse, boolean disableAdmissionLimit) {
        public Settings {
            if (approvalDelaySeconds < 0 || approvalDelaySeconds > 120) {
                throw new IllegalArgumentException("Approval delay must be between 0 and 120 seconds");
            }
        }
    }
}
