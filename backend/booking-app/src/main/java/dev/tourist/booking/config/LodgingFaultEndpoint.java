package dev.tourist.booking.config;

import dev.tourist.lodging.api.LodgingFaultControls;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.actuate.endpoint.annotation.Endpoint;
import org.springframework.boot.actuate.endpoint.annotation.ReadOperation;
import org.springframework.boot.actuate.endpoint.annotation.WriteOperation;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@Endpoint(id = "lodgingfaults")
@ConditionalOnProperty(name = "tourist.lodging.fault-controls-enabled", havingValue = "true")
class LodgingFaultEndpoint {
    private final LodgingFaultControls faults;

    LodgingFaultEndpoint(LodgingFaultControls faults) { this.faults = faults; }

    @ReadOperation
    public LodgingFaultControls.Settings status() { return faults.current(); }

    @WriteOperation
    public LodgingFaultControls.Settings configure(@Nullable Integer approvalDelaySeconds,
            @Nullable Boolean dropApprovalResponse, @Nullable Boolean disableAdmissionLimit) {
        return faults.configure(approvalDelaySeconds, dropApprovalResponse, disableAdmissionLimit);
    }
}
