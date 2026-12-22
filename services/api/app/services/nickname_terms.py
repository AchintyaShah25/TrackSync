"""Terms that make a public nickname unacceptable (decision 0053).

Kept as code, not a data file, so it always ships with the API image. Lower-case, letters
only; the checker normalizes nicknames (leetspeak, separators, repeated letters) before
comparing. To add a term, append it to the right set and add a test case.

ANYWHERE: unambiguous terms, blocked even inside a longer name ("xXfuckXx").
WHOLE_WORD: short or ambiguous terms, blocked only as a whole word, so innocent names that
contain them ("Cassandra", "Scunthorpe", "Dickens") stay allowed.
RESERVED: names that would pose as the site, its staff, or the sport's bodies.
"""

ANYWHERE = frozenset(
    {
        # profanity
        "fuck", "fuk", "fck", "shit", "bitch", "bastard", "bollock", "wanker", "twat",
        "motherf", "asshole", "arsehole", "dickhead", "douche", "bullshit", "jackass",
        "dumbass", "fatass", "badass", "smartass", "kissmyass",
        # sexual
        "pussy", "penis", "vagina", "dildo", "blowjob", "handjob", "rimjob", "boner",
        "cumshot", "jizz", "orgasm", "porn", "hentai", "milf", "horny", "masturbat",
        "ejaculat", "clitoris", "testicle", "scrotum", "nude", "naked", "sexy",
        "erotic", "fetish", "bondage", "incest", "paedo",
        "molest", "slut", "whore", "hooker", "prostitut", "titties", "boobs", "boobies",
        # slurs and hate
        "nigger", "nigga", "niga", "faggot", "fagot", "retard", "spastic", "tranny",
        "chink", "gook", "kike", "wetback", "beaner", "raghead", "towelhead",
        "darkie", "shemale", "hitler", "kkk",
        "siegheil", "whitepower", "genocide", "holocaust",
        # violence and self-harm
        "killyourself", "suicide", "terrorist", "jihad", "murder",
    }
)  # fmt: skip

WHOLE_WORD = frozenset(
    {
        "ass", "arse", "cum", "dick", "cock", "tit", "tits", "fag", "fags", "hoe", "hoes",
        "piss", "crap", "damn", "sex", "jap", "nig", "homo", "lesbo", "porno", "xxx",
        "bum", "butt", "knob", "prick", "turd", "poop", "pee", "puta", "cunt", "kunt",
        "wtf", "stfu", "gtfo", "fu", "fy", "suck", "sucks", "die", "kill",
        # ambiguous inside other words ("Grapes", "Therapist", "Torpedo", "Analyst",
        # "Raccoon", "Spicy", "Nazir", "Swanky"), so whole words only
        "rape", "raped", "rapist", "rapists", "pedo", "pedos", "anal", "paki", "pakis",
        "coon", "coons", "spic", "spics", "isis", "kys", "heil", "dyke", "dykes", "gypsy",
        "nazi", "nazis", "wank",
    }
)  # fmt: skip

RESERVED = frozenset(
    {
        "admin", "administrator", "moderator", "mod", "mods", "official", "staff",
        "support", "system", "root", "owner", "tracksync", "fia", "fom", "formula1",
        "formulaone", "f1", "fone", "null", "undefined", "anonymous", "deleted",
        "everyone", "here",
    }
)  # fmt: skip
