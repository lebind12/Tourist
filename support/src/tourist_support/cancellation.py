import re
from decimal import Decimal

# Keys select facts in company.yaml. The aliases describe where each approved fact applies.
TRANSPORT_BEFORE = (
    r"(?:당일\s*)?출발\s*(?:당일\s*출발\s*)?(?:시각\s*)?(?:(?:\d+\s*(?:시간|분)\s*)?전|직전)(?:까지)?"
)
TRANSPORT_AFTER = r"출발\s*(?:시각\s*)?(?:부터|이후|후|뒤|정각)"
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
        "free": r"(?:출발\s*)?2\s*일\s*전\s*23:59까지",
        "before": r"(?:이후\s*|출발\s*1일\s*전\s*00:00부터\s*)?" + TRANSPORT_BEFORE,
        "after": TRANSPORT_AFTER,
    },
}
FEE = re.compile(r"수수료|위약금|페널티")
REFUND = re.compile(r"환불|돌려(?:드리|드립|드려|받|주|줍)")
CLAUSE_BREAK = re.compile(r"[;!?\n]|[.,](?!\d)|(?<=이고|이며|없고)\s+(?!아니)")
PERCENT_VALUE = r"(?P<percent>\d+(?:\.\d+)?)\s*%"
FEE_TERM = r"(?:수수료(?:율)?|위약금|페널티)"
REFUND_TERM = r"(?:환불(?:률|액)?)"
ENDING = r"(?:이에요|예요|이다|다|이고|이며|입니다|이고요)?"
TOPIC = (
    r"(?:(?:일반\s*(?:버스|열차|교통편)|명절\s*(?:승차권|열차표)|숙소(?:\s*예약)?)"
    r"(?:표|의)?(?:은|는)?\s+)?"
)
CONNECTOR = r"(?:라면|이면|에는|에|은|는|부터는)?\s*(?:취소(?:할\s*때|하면|는| 시)?\s*)?"
DIFFERENCE = re.compile(
    rf"(?:(?:수수료율\s*)?차이(?:는|가)?\s*)?{PERCENT_VALUE}\s*포인트(?:\s*차이)?{ENDING}"
)
ASKED_DAY = re.compile(r"(?<![\d~–-])(\d+)\s*일\s*(?:전|뒤|후|남|앞으로)")
SINGLE_DAY = re.compile(r"(?:(?:체크인|입실|출발)\s*)?(?:(\d+)\s*일\s*전|전날)")
LEAD_TIME = re.compile(r"(\d+)\s*(시간|분)\s*(?:전|뒤|후|남)")
MINUTES_PER_DAY = 24 * 60


def rate_clause(period: str, meaning: str) -> re.Pattern[str]:
    if meaning == "fee":
        value = (
            rf"(?:(?P<free>무료{ENDING}|{FEE_TERM}(?:가|는)?\s*"
            rf"(?:없(?:다|어요|고|으며|습니다)|없이\s*취소할\s*수\s*있어요))|"
            rf"(?:{FEE_TERM}(?:는|가)?\s*)?{PERCENT_VALUE}"
            rf"(?:를?\s*{FEE_TERM}|를?\s*(?:떼요|부과(?:해요|돼요|됩니다)))?{ENDING})"
        )
    else:
        value = (
            rf"(?:(?P<full>전액\s*환불(?:해요|돼요|합니다|됩니다)?)|"
            rf"(?P<none>환불(?:이|은)?\s*(?:불가(?:예요|합니다)?|없어요|되지\s*않아요))|"
            rf"(?:{REFUND_TERM}(?:은|는|이)?\s*)?{PERCENT_VALUE}(?:를|가)?\s*"
            rf"(?:{REFUND_TERM}(?:해요|한다|합니다|돼요|됩니다|하고)?|돌려(?:드려요|드리고|받아요))?{ENDING})"
        )
    return re.compile(rf"{TOPIC}(?P<period>{period}){CONNECTOR}{value}")


def clause_rate(match: re.Match[str]) -> Decimal:
    if match["percent"] is not None:
        return Decimal(match["percent"])
    return Decimal(100 if match.groupdict().get("full") else 0)


def lead_minutes(match: re.Match[str]) -> int:
    return int(match[1]) * (60 if match[2] == "시간" else 1)


def rate_claims_match(number: str, facts: dict[str, str], required: list[str], text: str, question: str) -> bool:
    meaning = "refund" if number == "2.3" else "fee"
    rules = {key: rate_clause(period, meaning) for key, period in PERIODS[number].items()}
    source = {}
    for key, rule in rules.items():
        match = rule.fullmatch(facts.get(key, "").removesuffix("."))
        if match is None:
            raise ValueError(f"규정 {number}의 {key} 기준 문장에서 요율을 읽을 수 없습니다")
        source[key] = clause_rate(match)
    other_facts = {fact.removesuffix(".") for key, fact in facts.items() if key not in rules}
    requested_days = {int(day) for day in ASKED_DAY.findall(question)}
    if "전날" in question:
        requested_days.add(1)
    if number == "3.1" and not requested_days:
        requested_days.add(1)
    requested_leads = {lead_minutes(match) for match in LEAD_TIME.finditer(question)}
    expected = set(required)
    found: set[str] = set()
    differences = set()
    for clause in CLAUSE_BREAK.split(text):
        clause = clause.strip()
        if not clause or clause in other_facts:
            continue
        if (REFUND if meaning == "fee" else FEE).search(clause):
            return False
        difference = DIFFERENCE.fullmatch(clause)
        if difference:
            differences.add(clause_rate(difference))
            continue
        matches = {key: match for key, rule in rules.items() if (match := rule.fullmatch(clause))}
        if not matches and len(required) == 1:
            bare = rate_clause("", meaning).fullmatch(clause)
            if bare:
                matches[required[0]] = bare
        if not matches and re.search(r"%|무료|수수료|위약금|환불|돌려", clause):
            return False
        for key, match in matches.items():
            period = match["period"]
            elapsed = LEAD_TIME.search(period)
            if elapsed:
                minutes = lead_minutes(elapsed)
                same_day = "당일" in period
                if minutes >= MINUTES_PER_DAY and number == "3.1" and not same_day:
                    key = "free"
                else:
                    # A short interval alone can cross midnight. Keep the question's exact scenario or require a day.
                    exact_scenario = minutes in requested_leads and not period.endswith("까지")
                    if not (0 < minutes < MINUTES_PER_DAY and (same_day or exact_scenario)):
                        return False
            if clause_rate(match) != source[key]:
                return False
            if len(expected) > 1:
                day = SINGLE_DAY.fullmatch(period)
                if day and int(day[1] or 1) not in requested_days:
                    continue
                if elapsed and minutes not in requested_leads:
                    continue
            found.add(key)
    rates = {source[key] for key in expected}
    supported_difference = {max(rates) - min(rates)} if len(expected) == 2 else set()
    return expected <= found and differences <= supported_difference
