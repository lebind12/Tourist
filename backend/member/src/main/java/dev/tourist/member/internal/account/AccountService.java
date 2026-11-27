package dev.tourist.member.internal.account;

import java.time.Clock;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;

import dev.tourist.member.api.MemberDirectory;
import dev.tourist.member.api.MemberProfileView;
import org.postgresql.util.PSQLException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

@Service
public class AccountService implements MemberDirectory {

    private static final Pattern EMAIL = Pattern.compile(
            "[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*");
    private static final String WHITESPACE = "[\\s\\p{Zs}\\u2028\\u2029\\uFEFF]";
    private static final Pattern EDGE_WHITESPACE = Pattern.compile("^" + WHITESPACE + "+|" + WHITESPACE + "+$");
    private static final Pattern DISPLAY_NAME_CONTROLS =
            Pattern.compile("[\\p{Cc}\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]");
    private static final String DUMMY_PASSWORD = "tourist-bcrypt-placeholder";

    private final AccountRepository accounts;
    private final Clock clock;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);
    private final String dummyHash = bcrypt.encode(DUMMY_PASSWORD);

    AccountService(AccountRepository accounts, Clock clock) {
        this.accounts = accounts;
        this.clock = clock;
    }

    public Account signUp(String email, String password, String displayName) {
        String normalizedEmail = normalizeEmail(email);
        if (!isValidEmail(normalizedEmail)) {
            throw new ValidationFailedException("Invalid email");
        }
        String name = trim(displayName);
        int nameLength = name.codePointCount(0, name.length());
        if (nameLength < 1 || nameLength > 20 || DISPLAY_NAME_CONTROLS.matcher(displayName).find()) {
            throw new ValidationFailedException("Invalid display name");
        }
        PasswordPolicy.validate(password);

        var account = new Account(UUID.randomUUID(), normalizedEmail, bcrypt.encode(password), name,
                Account.Kind.REGULAR, clock.instant());
        try {
            accounts.insert(account);
        } catch (DuplicateKeyException error) {
            if (error.getMostSpecificCause() instanceof PSQLException postgres
                    && postgres.getServerErrorMessage() != null
                    && "account_lower_email_unique".equals(postgres.getServerErrorMessage().getConstraint())) {
                throw new EmailTakenException();
            }
            throw error;
        }
        return account;
    }

    public Account startTrial() {
        int suffix = ThreadLocalRandom.current().nextInt(1_000, 10_000);
        var account = new Account(UUID.randomUUID(), null, null, "체험 사용자 " + suffix,
                Account.Kind.TRIAL, clock.instant());
        accounts.insert(account);
        return account;
    }

    public Account authenticate(String email, String password) {
        String normalizedEmail = normalizeEmail(email);
        var account = isValidEmail(normalizedEmail) ? accounts.findByEmail(normalizedEmail).orElse(null) : null;
        boolean fitsBcrypt = PasswordPolicy.fitsBcrypt(password);
        String hash = account != null && fitsBcrypt ? account.passwordHash() : dummyHash;
        boolean matches = bcrypt.matches(fitsBcrypt ? password : DUMMY_PASSWORD, hash);
        if (account == null || !fitsBcrypt || !matches) {
            throw new InvalidCredentialsException();
        }
        return account;
    }

    @Override
    public Optional<MemberProfileView> find(UUID id) {
        return accounts.findById(id)
                .map(account -> new MemberProfileView(account.id(), account.displayName(), account.kind().value(),
                        account.email()));
    }

    private static String trim(String input) {
        return input == null ? "" : EDGE_WHITESPACE.matcher(input).replaceAll("");
    }

    private static String normalizeEmail(String email) {
        return trim(email).toLowerCase(Locale.ROOT);
    }

    private static boolean isValidEmail(String email) {
        return email.codePointCount(0, email.length()) <= 254 && EMAIL.matcher(email).matches();
    }
}
