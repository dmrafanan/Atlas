from atlas.generation.evaluation import token_f1


def test_token_f1_rewards_matching_answer_content() -> None:
    score = token_f1(
        "Employees receive 10 paid sick leave days.",
        "Full-time employees receive 10 paid sick-leave days per calendar year.",
    )

    assert score > 0.7


def test_token_f1_is_zero_for_unrelated_answer() -> None:
    assert token_f1("Production rollback", "Paid parental leave") == 0.0
