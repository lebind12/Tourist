package dev.tourist.queue.internal;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/holiday/events/{eventId}/queue-tickets")
final class QueueController {

    private final QueueService queue;

    QueueController(QueueService queue) {
        this.queue = queue;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Mono<QueueService.Joined> join(@PathVariable String eventId,
                                  @RequestHeader(name = "X-Tourist-Actor", required = false) String actor) {
        return queue.join(eventId, "bot".equals(actor));
    }

    @GetMapping("/{ticketId}")
    QueueService.Position poll(@PathVariable String eventId, @PathVariable String ticketId) {
        return queue.poll(eventId, ticketId);
    }

    @PostMapping("/{ticketId}/admission")
    Mono<QueueService.Admission> admit(@PathVariable String eventId, @PathVariable String ticketId) {
        return queue.admit(eventId, ticketId);
    }

    @ExceptionHandler(QueueFailure.Rejection.class)
    ResponseEntity<Problem> problem(QueueFailure.Rejection rejection) {
        var failure = rejection.failure;
        return ResponseEntity.status(failure.status)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new Problem("about:blank", failure.status.getReasonPhrase(), failure.status.value(), failure.name()));
    }

    record Problem(String type, String title, int status, String code) {
    }
}
