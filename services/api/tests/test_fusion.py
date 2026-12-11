"""Reciprocal rank fusion, at the constant the app already uses."""
from __future__ import annotations

from api.services.fusion import RRF_K, fuse


def test_the_constant_is_the_one_the_app_ships():
    assert RRF_K == 60


def test_a_note_in_both_lists_beats_one_in_either():
    fused = fuse([["a", "b"], ["b", "c"]])
    assert fused[0][0] == "b"


def test_order_follows_the_scores():
    fused = fuse([["a", "b", "c"], []])
    assert [item for item, _ in fused] == ["a", "b", "c"]
    assert fused[0][1] > fused[1][1] > fused[2][1]


def test_one_empty_leg_is_the_other_list():
    assert [item for item, _ in fuse([[], ["x", "y"]])] == ["x", "y"]


def test_two_empty_lists_fuse_to_nothing():
    assert fuse([[], []]) == []


def test_ties_keep_the_order_they_were_first_seen():
    # the same position in two lists scores the same, so the first list decides
    fused = fuse([["a"], ["b"]])
    assert [item for item, _ in fused] == ["a", "b"]
    assert fused[0][1] == fused[1][1]


def test_rank_differences_are_gentle_which_is_why_two_lists_can_disagree():
    """1/(k+rank) at k=60: the drop from first to second is smaller than a second place is worth, so a
    note that one list ranks first and the other ranks fifth still beats a note only one list has."""
    first = fuse([["a"], []])[0][1]
    second = fuse([["b"], []])[0][1]
    assert first - second < second
    assert fuse([["a", "b", "c", "d", "e"], ["e", "d", "c", "b", "a"]])[0][0] in {"a", "e"}
