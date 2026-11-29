import re
from decimal import Decimal

NATIVE_DAYS = {"하루": 1, "이틀": 2, "사흘": 3, "나흘": 4, "닷새": 5, "엿새": 6, "이레": 7}
# Keys select facts in company.yaml. The aliases describe where each approved fact applies.
TRANSPORT_BEFORE = (
    r"(?:당일\s*)?출발\s*(?:당일\s*출발\s*)?(?:시각\s*)?(?:(?:\d+\s*(?:시간|분)\s*)?전|직전)(?:까지)?"
)
TRANSPORT_AFTER = (
    r"(?:이미\s*출발한(?:\s*(?:일반\s*)?(?:버스|열차)\s*표)?|"
    r"(?:출발\s*(?:시각\s*)?)?정각(?:부터)?|출발\s*(?:시각\s*)?(?:이후(?:부터)?|부터|후|뒤))"
)
PERIODS = {
    "2.3": {
        "full": r"(?:체크인|입실)?\s*(?:7일\s*이전\s*또는\s*7일\s*전|(?:[7-9]|[1-9]\d+)\s*일\s*(?:이상\s*)?(?:이전|전(?:까지)?))",
        "partial70": r"(?:체크인|입실)?\s*(?:3\s*[~–-]\s*6|[3-6])\s*일\s*전",
        "partial50": r"(?:체크인|입실)?\s*(?:(?:1\s*[~–-]\s*2|[12])\s*일\s*전|전날)",
        "none": r"(?:(?:체크인|입실)\s*)?당일",
    },
    "3.1": {
        "free": r"(?:출발\s*)?(?:전날(?:까지)?|[1-9]\d*\s*일\s*(?:이전|전(?:까지)?))",
        "before": TRANSPORT_BEFORE,
        "after": TRANSPORT_AFTER,
    },
    "4.2": {
        "free": r"(?:출발\s*)?(?:2\s*일\s*전\s*23:59까지|(?:[3-9]|[1-9]\d+)\s*일\s*전)",
        "before": r"(?:이후\s*|출발\s*1일\s*전\s*00:00부터\s*)?" + TRANSPORT_BEFORE,
        "after": TRANSPORT_AFTER,
    },
}
FEE = re.compile(r"수수료|위약금|페널티")
REFUND = re.compile(r"환불|돌려(?:드리|드립|드려|받|주|줍)")
CLAUSE_BREAK = re.compile(r"[;!?\n]|[.,](?!\d)|(?<=이고|이며|없고)\s+(?!아니)")
PERCENT_VALUE = r"(?P<percent>\d+(?:\.\d+)?)\s*%"
FEE_TERM = r"(?:(?:취소\s*)?수수료(?:율)?|위약금|페널티)"
REFUND_TERM = r"(?:환불(?:률|액)?)"
ENDING = r"(?:이에요|예요|이다|다|이고|이며|입니다|이고요)?"
RAIL_SERVICE = r"(?:열차|기차|철도|KTX|SRT)"
ROAD_SERVICE = r"(?:고속버스|시외버스|버스)"
VEHICLE = rf"(?:{RAIL_SERVICE}|{ROAD_SERVICE})"
TICKET = r"(?:\s*(?:승차권|표))?"
RAIL_TICKET = rf"(?:{RAIL_SERVICE}{TICKET}|승차권)"
HOLIDAY = r"(?:설(?:날)?|추석|명절)(?:\s*(?:명절|연휴))?"
SPECIAL_BOOKING = r"특별\s*예매"
HOLIDAY_PRODUCT = (
    rf"(?:{HOLIDAY}\s*(?:{SPECIAL_BOOKING}(?:\s*(?:{VEHICLE}{TICKET}|승차권|표))?|{VEHICLE}{TICKET}|승차권|표)"
    rf"|{VEHICLE}\s*(?:의\s*)?{HOLIDAY}(?:\s*{SPECIAL_BOOKING})?{TICKET})"
)
ORDINARY_PRODUCT = (
    rf"(?:(?:일반|보통)\s*(?:{VEHICLE}|교통(?:편)?|운행편|승차권)|"
    rf"{VEHICLE}\s*(?:의\s*)?(?:일반|보통)|{ROAD_SERVICE}){TICKET}(?:\s*예약)?"
)
LODGING_PRODUCT = r"(?:숙소|숙박|호텔|객실)(?:\s*예약)?"
PRODUCT_LABEL = rf"(?:{HOLIDAY_PRODUCT}|{ORDINARY_PRODUCT}|{LODGING_PRODUCT}|{RAIL_TICKET})"
PRODUCT_SCOPE = re.compile(
    rf"(?P<holiday>{HOLIDAY_PRODUCT})|(?P<ordinary>{ORDINARY_PRODUCT})|"
    rf"(?P<lodging>{LODGING_PRODUCT}|체크인|입실)|(?P<rail>{RAIL_TICKET})",
    re.IGNORECASE,
)
PRODUCT_ARTICLES = {"holiday": {"4.2"}, "ordinary": {"3.1"}, "lodging": {"2.3"}, "rail": {"3.1", "4.2"}}
PRODUCT_CONTRAST = re.compile(
    rf"(?P<subject>{PRODUCT_LABEL}(?:[은는이가]|의\s*경우)\s+)?"
    rf"(?P<reference>{PRODUCT_LABEL})(?:(?:과|와)(?:는)?\s*달리|[이가]?\s*(?:아닌|아니라))"
    r"(?:\s+|$)",
    re.IGNORECASE,
)
PRODUCT_COMPARISON = re.compile(
    rf"(?:(?P<subject_first>{PRODUCT_LABEL})(?:\s*규정)?[은는]\s+)?"
    rf"(?P<reference>{PRODUCT_LABEL})(?:과|와)(?:는)?\s*"
    rf"(?:(?P<subject_last>{PRODUCT_LABEL})(?:의|은|는)?\s+)?"
    r"(?:다른\s*규정(?:입니다|이에요)|(?:규정|요율)[이은가는]?\s*다릅니다|같지\s*않습니다)",
    re.IGNORECASE,
)
PRODUCT_EXCLUSION = re.compile(
    rf"(?P<reference>{PRODUCT_LABEL})(?:의?\s*(?:기준|대상|규정|요율))?[이가은는]?\s*(?:아닙니다|아니에요)",
    re.IGNORECASE,
)
CLAIMS_WITH_DELIMITERS = re.compile(f"({CLAUSE_BREAK.pattern})")
TOPIC = rf"(?:{PRODUCT_LABEL}(?:의|은|는)?\s+)?"
CONNECTOR = r"(?:라면|이면|에는|에|은|는|부터는|의)?\s*(?:취소(?:할\s*때|하면|는|라면| 시(?:에는)?)?\s*)?"
DIFFERENCE = re.compile(
    rf"(?:(?:수수료(?:율)?\s*)?차이(?:는|가)?\s*)?{PERCENT_VALUE}\s*포인트(?:\s*차이)?{ENDING}"
)
LODGING_PERIOD = r"(?:" + "|".join(PERIODS["2.3"].values()) + r")"
LODGING_RESPECTIVELY = re.compile(
    rf"(?P<first>{LODGING_PERIOD})(?:과|와|,\s*)\s*(?P<second>{LODGING_PERIOD}){CONNECTOR}"
    rf"각각\s*(?P<rate1>\d+(?:\.\d+)?)\s*%\s*(?:,|와|과)\s*{PERCENT_VALUE}"
)
LODGING_RATE_FIRST = re.compile(
    rf"{TOPIC}(?:{REFUND_TERM}[은는이가]?\s*)?{PERCENT_VALUE}[은는이가]\s*"
    rf"(?P<period>{LODGING_PERIOD}){ENDING}"
)
ASKED_DAY = re.compile(r"(?<![\d~–-])(\d+)\s*일\s*(?:전|뒤|후|남|앞으로)")
SINGLE_DAY = re.compile(r"(?:(?:체크인|입실|출발)\s*)?(?:(\d+)\s*일\s*전|전날)")
LEAD_TIME = re.compile(r"(\d+)\s*(시간|분)\s*(?:전|뒤|후|남)")
MINUTES_PER_DAY = 24 * 60
NATIVE_EQUIVALENT = re.compile(r"(" + "|".join(NATIVE_DAYS) + r")\s*\((\d+)\s*일\)")
RANGE_EXAMPLE = re.compile(r"(\d+)\s*[~–-]\s*(\d+)\s*일\s*전\s*\((\d+)\s*일\s*전\s*(?:도\s*)?포함\)")
ROUNDING = re.compile(
    r"환불액은\s*(\d[\d,]*)원\s*미만을\s*버리고\s*(\d[\d,]*)원\s*단위로\s*계산"
    r"(?:한다|합니다|하여\s*지급됩니다)"
)
COMPARISON = re.compile(
    r"출발\s*전날(?:\s*취소할\s*때)?(?:과|와|이랑)\s*"
    r"출발\s*(직전|이후|후|뒤|전)(?:\s*취소할\s*때)?(?:의|에는|에|은|는)?\s*"
)
CLOCK = r"(오전|오후)?\s*(\d{1,2})(?::(\d{2})|시)"
CLOCK_SCENARIO = re.compile(
    rf"^{CLOCK}\s*(?:출발\s*)?(?:버스|열차)(?:표)?(?:를|을)\s*(?:당일\s*)?{CLOCK}에\s*"
    r"취소하는\s*것은\s*(출발\s*(?:당일\s*출발\s*전|시각\s*이후))(?:\s*취소)?에\s*해당(?:합니다|하므로)\s*(.*)$"
)
TOMORROW_SCENARIO = re.compile(r"내일\s*(?:탑승|출발)\s*예정인\s*(?:일반\s*)?(?:버스|열차)표를\s*오늘\s*취소\s*(.*)")
TODAY_LODGING = re.compile(r"오늘\s*(?:저녁\s*)?체크인\s*예정인\s*예약을\s*오늘\s*(?:정오에\s*)?취소\s*(.*)")
NO_DIFFERENCE = re.compile(r"(?:수수료(?:율)?\s*)?차이(?:는|가)?\s*없(?:습니다|어요|다)")
DIFFERENT = "서로 다릅니다"
LEADING_EXPLANATION = re.compile(
    rf"^(?:(?:따라서|그러므로)\s+|(?:일반\s*교통편인\s*)?{PRODUCT_LABEL}"
    r"(?:\s*취소\s*시\s*(?:환불률|수수료율))?(?:의\s*경우|은|는|을|를|에서)\s*|"
    r"숙소\s+(?=체크인))+", re.IGNORECASE,
)


def normalize_rate_prose(text: str) -> str:
    text = NATIVE_EQUIVALENT.sub(
        lambda m: f"{m[2]}일" if NATIVE_DAYS[m[1]] == int(m[2]) else m[0], text,
    )
    text = RANGE_EXAMPLE.sub(
        lambda m: f"{m[1]}~{m[2]}일 전" if int(m[1]) <= int(m[3]) <= int(m[2]) else m[0], text,
    )
    text = re.sub(r"\b(?:네|예),\s*", "", text)
    text = re.sub(r"출발\s*시각\s*정각을\s*포함하여\s*(?=출발\s*시각부터)", "", text)
    text = re.sub(r"출발\s*시각에\s*취소하는\s*경우,\s*(?=출발\s*시각부터)", "", text)
    text = re.sub(r"당일이더라도\s*출발", "당일 출발", text)
    text = re.sub(r"(?:숙소\s*예약을\s*)?취소(?:하시는|하는)\s*경우(?:에는)?|"
                  r"(?:숙소\s*예약을\s*)?취소(?:하시면|하면)", "취소", text)
    text = re.sub(r"(?<=%)의\s*", " ", text)
    text = re.sub(r"(?<=%)만\s*(?=환불)", " ", text)
    text = re.sub(r"(?:환불되므로|환불되어|환불되며|환불하며)", "환불한다,", text)
    text = re.sub(r"(?<=%)이므로", ",", text)
    text = re.sub(r"(?<=%)로\s*모두\s*동일하므로", ", 차이는 없다,", text)
    text = re.sub(r"(?<=%)로\s*서로\s*다릅니다", f", {DIFFERENT}", text)
    text = re.sub(r"수수료가\s*없(?:으며|으므로)", "수수료가 없다,", text)
    text = re.sub(r"환불액이\s*절반으로\s*줄어듭니다", "50% 환불", text)
    text = re.sub(r"수수료\s*없이\s*무료로\s*취소하실\s*수\s*있습니다", "무료", text)
    text = re.sub(r"환불을\s*받으실\s*수\s*없습니다", "환불 불가", text)
    return text


def rate_clause(period: str, meaning: str) -> re.Pattern[str]:
    if meaning == "fee":
        value = (
            rf"(?:(?P<free>무료{ENDING}|{FEE_TERM}[은는이가]?\s*"
            rf"(?:없(?:다|어요|고|으며|습니다)|발생하지\s*않습니다|없이\s*취소할\s*수\s*있어요))|"
            rf"(?:{FEE_TERM}[은는이가]?\s*)?{PERCENT_VALUE}"
            rf"(?:[를가]?\s*(?:{FEE_TERM}[은는이가]?\s*)?"
            rf"(?:떼요|부과(?:해요|돼요|됩니다|합니다)|적용됩니다|발생합니다)?)?{ENDING})"
        )
    else:
        value = (
            rf"(?:(?P<full>전액\s*환불(?:해요|돼요|합니다|됩니다|받으실\s*수\s*(?:있습니다|있어요))?)|"
            rf"(?P<none>환불(?:이|은)?\s*(?:불가(?:예요|합니다)?|없어요|되지\s*않아요))|"
            rf"(?:{REFUND_TERM}(?:은|는|이)?\s*)?{PERCENT_VALUE}(?:를|가)?\s*"
            rf"(?:{REFUND_TERM}(?:해요|한다|합니다|돼요|되다|됩니다|하고|받으실\s*수\s*(?:있습니다|있어요))?"
            rf"|돌려(?:드려요|드리고|받아요))?{ENDING})"
        )
    return re.compile(rf"{TOPIC}(?P<period>{period}){CONNECTOR}{value}")


def clause_rate(match: re.Match[str]) -> Decimal:
    if match["percent"] is not None:
        return Decimal(match["percent"])
    return Decimal(100 if match.groupdict().get("full") else 0)


def lead_minutes(match: re.Match[str]) -> int:
    return int(match[1]) * (60 if match[2] == "시간" else 1)


def clock_minutes(meridiem: str | None, hour: str, minute: str | None) -> int:
    hours = int(hour)
    minutes = int(minute or 0)
    if minutes >= 60 or (meridiem and not 1 <= hours <= 12) or hours >= 24:
        return -1
    if meridiem:
        hours = hours % 12 + (12 if meridiem == "오후" else 0)
    return hours * 60 + minutes


def rounding_amounts(statement: str) -> tuple[int, ...]:
    match = ROUNDING.fullmatch(statement)
    return tuple(int(value.replace(",", "")) for value in match.groups()) if match else ()


def compared_periods(number: str, endpoint: str) -> tuple[str, str]:
    eve = "before" if number == "4.2" else "free"
    departure = "before" if endpoint in {"전", "직전"} else "after"
    return eve, departure


def checked_clock_period(scenario: re.Match[str], question: str) -> str | None:
    departure = clock_minutes(scenario[1], scenario[2], scenario[3])
    cancellation = clock_minutes(scenario[4] or scenario[1], scenario[5], scenario[6])
    period = "before" if cancellation < departure else "after"
    asserted = "before" if "당일" in scenario[7] else "after"
    if min(departure, cancellation) < 0 or asserted != period:
        return None
    asked_clocks = re.findall(CLOCK, question)
    if len(asked_clocks) == 2:
        first, second = asked_clocks
        asked_times = clock_minutes(*first), clock_minutes(second[0] or first[0], *second[1:])
        if (departure, cancellation) != asked_times:
            return None
    return period


def scope_articles(product: re.Match[str]) -> set[str]:
    return PRODUCT_ARTICLES[product.lastgroup]


def without_product_references(text: str, article: str) -> str | None:
    parts = CLAIMS_WITH_DELIMITERS.split(text)
    for index in range(0, len(parts), 2):
        claim = parts[index].strip()
        comparison = PRODUCT_COMPARISON.fullmatch(claim)
        exclusion = PRODUCT_EXCLUSION.fullmatch(claim)
        contrast = PRODUCT_CONTRAST.match(claim)
        reference = comparison or exclusion or contrast
        if reference:
            scope = PRODUCT_SCOPE.fullmatch(reference["reference"])
            if scope is None or article in scope_articles(scope):
                return None
            if comparison:
                subjects = (comparison["subject_first"], comparison["subject_last"])
                for subject in filter(None, subjects):
                    scope = PRODUCT_SCOPE.fullmatch(subject)
                    if scope is None or article not in scope_articles(scope):
                        return None
            claim = claim[reference.end():]
            if reference is contrast:
                claim = (contrast["subject"] or "") + claim
        if any(article not in scope_articles(product) for product in PRODUCT_SCOPE.finditer(claim)):
            return None
        if reference:
            parts[index] = claim
    return "".join(parts)


def rate_claims_match(number: str, facts: dict[str, str], required: list[str], text: str, question: str) -> bool:
    meaning = "refund" if number == "2.3" else "fee"
    text = text.replace("**", "")
    # Check the original scope before normalization removes any topic or rate label.
    if (REFUND if meaning == "fee" else FEE).search(text):
        return False
    text = without_product_references(text, number)
    if text is None:
        return False
    rules = {key: rate_clause(period, meaning) for key, period in PERIODS[number].items()}
    source = {}
    for key, rule in rules.items():
        match = rule.fullmatch(facts.get(key, "").removesuffix("."))
        if match is None:
            raise ValueError(f"규정 {number}의 {key} 기준 문장에서 요율을 읽을 수 없습니다")
        source[key] = clause_rate(match)
    other_facts = {fact.removesuffix(".") for key, fact in facts.items() if key not in rules}
    rounding = rounding_amounts(facts.get("rounding", "").removesuffix("."))
    requested_days = {int(day) for day in ASKED_DAY.findall(question)}
    if "전날" in question:
        requested_days.add(1)
    if number == "3.1" and not requested_days:
        requested_days.add(1)
    requested_leads = {lead_minutes(match) for match in LEAD_TIME.finditer(question)}
    ambiguous_day = number == "3.1" and "당일" not in question and any(
        0 < minutes < MINUTES_PER_DAY for minutes in requested_leads
    )
    expected = set(required)
    found: set[str] = set()
    differences = set()
    asserts_different = False
    compared = COMPARISON.search(question) if meaning == "fee" else None
    comparison_periods = compared_periods(number, compared[1]) if compared else tuple(required)
    approved_difference = None
    if len(comparison_periods) == 2:
        first, second = comparison_periods
        approved_difference = abs(source[first] - source[second])
    recent_period = None
    bare_rule = rate_clause("", meaning)
    for clause in CLAUSE_BREAK.split(normalize_rate_prose(text)):
        clause = LEADING_EXPLANATION.sub("", clause.strip())
        if not clause or clause in other_facts:
            continue
        amounts = rounding_amounts(clause)
        if amounts:
            if amounts != rounding:
                return False
            continue
        difference = DIFFERENCE.fullmatch(clause)
        if difference or NO_DIFFERENCE.fullmatch(clause):
            differences.add(clause_rate(difference) if difference else Decimal(0))
            continue
        if clause == DIFFERENT:
            asserts_different = True
            continue
        comparison = COMPARISON.match(clause) if meaning == "fee" else None
        if comparison:
            first, second = compared_periods(number, comparison[1])
            rest = clause[comparison.end():].removeprefix("둘 다").strip()
            if NO_DIFFERENCE.fullmatch(rest):
                if source[first] != source[second] or not {first, second} <= found:
                    return False
            else:
                claim = bare_rule.fullmatch(rest)
                if not claim or clause_rate(claim) != source[first] or source[first] != source[second]:
                    return False
                found.update({first, second})
                recent_period = second
            continue

        contextual_period = None
        if number == "3.1" and (scenario := TOMORROW_SCENARIO.fullmatch(clause)):
            contextual_period, clause = "free", scenario[1]
        elif number == "2.3" and (scenario := TODAY_LODGING.fullmatch(clause)):
            contextual_period, clause = "none", scenario[1]
        elif number == "3.1" and (scenario := CLOCK_SCENARIO.fullmatch(clause)):
            contextual_period = checked_clock_period(scenario, question)
            if contextual_period is None:
                return False
            clause = scenario[8]
            if not clause:
                if contextual_period not in found:
                    return False
                continue
        matches = {key: match for key, rule in rules.items() if (match := rule.fullmatch(clause))}
        if not matches and (bare := bare_rule.fullmatch(clause)):
            context = contextual_period or recent_period or (required[0] if len(expected) == 1 else None)
            if context is not None and not (ambiguous_day and context == "before"):
                matches[context] = bare
        if not matches and re.search(r"%|무료|수수료|위약금|환불|돌려", clause):
            return False
        for key, match in matches.items():
            period = match["period"]
            if ambiguous_day and key == "before" and "당일" not in period:
                return False
            elapsed = LEAD_TIME.search(period)
            if elapsed:
                minutes = lead_minutes(elapsed)
                same_day = "당일" in period
                if minutes >= MINUTES_PER_DAY and number == "3.1" and not same_day:
                    key = "free"
                elif not (0 < minutes < MINUTES_PER_DAY and same_day):
                    return False
            if clause_rate(match) != source[key]:
                return False
            recent_period = key
            if len(expected) > 1:
                day = SINGLE_DAY.fullmatch(period)
                if day and int(day[1] or 1) not in requested_days:
                    continue
                if elapsed and minutes not in requested_leads:
                    continue
            found.add(key)
    return expected <= found and (not differences or differences == {approved_difference}) and (
        not asserts_different or approved_difference not in {None, Decimal(0)}
    )



def lodging_pairs_match(facts: dict[str, str], text: str) -> bool:
    canonical_text = LODGING_RESPECTIVELY.sub(
        r"\g<first>에는 \g<rate1>%, \g<second>에는 \g<percent>%", normalize_rate_prose(text),
    )
    clauses = []
    for clause in CLAUSE_BREAK.split(canonical_text):
        candidate = LEADING_EXPLANATION.sub("", clause.strip())
        if reverse := LODGING_RATE_FIRST.fullmatch(candidate):
            candidate = f"{reverse['period']}에는 {reverse['percent']}%"
        clauses.append(candidate)
    for key, period in PERIODS["2.3"].items():
        rule = rate_clause(period, "refund")
        canonical = rule.fullmatch(facts[key].removesuffix("."))
        if canonical is None:
            raise ValueError(f"규정 2.3의 {key} 기준 문장에서 환불률을 읽을 수 없습니다")
        for clause in clauses:
            if (assertion := rule.fullmatch(clause)) and clause_rate(assertion) != clause_rate(canonical):
                return False
    return True
