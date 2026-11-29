package dev.tourist.queue.internal;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice(assignableTypes = {QueueController.class, AdminQueueController.class})
final class QueueProblemHandler {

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
