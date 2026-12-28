# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

from django.conf import settings
from django.db import models

from ..plane import Project
from .base import PLANE, WorkspaceModel


class TableColumns(WorkspaceModel):
    """The template fields one person shows as columns in a project's table of work items (table_columns.py).
    fields holds the fields' ids. Which of Plane's own columns they show is kept by Plane."""

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name=PLANE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name=PLANE)
    fields = models.JSONField(default=list)

    class Meta:
        db_table = "teamos_table_columns"
        constraints = [
            models.UniqueConstraint(
                fields=["project", "user"],
                name="teamos_table_columns_unique",
                violation_error_message="This person's columns for this project are kept already.",
            ),
        ]
