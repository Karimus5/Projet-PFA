package ma.emsi.reclamations.notification.error;

import org.springframework.http.HttpStatus;

/** Erreur métier portant son code HTTP ; transformée en ApiError par GlobalExceptionHandler. */
public class ApiException extends RuntimeException {

    private final HttpStatus status;

    public ApiException(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public static ApiException badRequest(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    public static ApiException unauthorized(String message) {
        return new ApiException(HttpStatus.UNAUTHORIZED, message);
    }

    /**
     * Notification inexistante OU appartenant à un autre utilisateur : même réponse 404 dans les
     * deux cas, pour ne jamais révéler l'existence des notifications d'autrui.
     */
    public static ApiException notificationNotFound(Long id) {
        return new ApiException(HttpStatus.NOT_FOUND, "Notification introuvable : " + id);
    }
}
