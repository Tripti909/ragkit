import unittest

from pydantic import ValidationError

from app.schemas import PipelineDefinition


class PipelineDefinitionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.pipeline = {
            "id": "support-rag",
            "name": "Support RAG",
            "nodes": [
                {
                    "id": "documents",
                    "type": "document_loader",
                    "position": {"x": 80, "y": 120},
                },
                {
                    "id": "answer",
                    "type": "chat_output",
                    "config": {"responseFormat": "plain_text"},
                    "position": {"x": 360, "y": 120},
                },
            ],
            "edges": [
                {
                    "id": "documents-answer",
                    "source": "documents",
                    "target": "answer",
                    "sourceHandle": "output",
                    "targetHandle": "input",
                }
            ],
        }

    def test_valid_pipeline_uses_shared_json_field_names_and_defaults(self) -> None:
        definition = PipelineDefinition.model_validate(self.pipeline)

        self.assertEqual(definition.schema_version, "1.0")
        self.assertEqual(definition.execution_settings.timeout_seconds, 300)
        self.assertEqual(definition.model_dump(by_alias=True)["schemaVersion"], "1.0")
        self.assertEqual(
            definition.model_dump(by_alias=True)["edges"][0]["sourceHandle"],
            "output",
        )

    def test_rejects_edges_with_unknown_endpoints(self) -> None:
        invalid_pipeline = {
            **self.pipeline,
            "edges": [
                {
                    "id": "missing-target",
                    "source": "documents",
                    "target": "unknown",
                }
            ],
        }

        with self.assertRaises(ValidationError):
            PipelineDefinition.model_validate(invalid_pipeline)

    def test_rejects_duplicate_node_ids(self) -> None:
        invalid_pipeline = {
            **self.pipeline,
            "nodes": [self.pipeline["nodes"][0], self.pipeline["nodes"][0]],
        }

        with self.assertRaises(ValidationError):
            PipelineDefinition.model_validate(invalid_pipeline)

    def test_rejects_unknown_node_types(self) -> None:
        invalid_pipeline = {
            **self.pipeline,
            "nodes": [
                {**self.pipeline["nodes"][0], "type": "unknown"},
                self.pipeline["nodes"][1],
            ],
        }

        with self.assertRaises(ValidationError):
            PipelineDefinition.model_validate(invalid_pipeline)

    def test_rejects_cycles_in_pipeline_graph(self) -> None:
        invalid_pipeline = {
            **self.pipeline,
            "edges": [
                {"id": "forward", "source": "documents", "target": "answer"},
                {"id": "backward", "source": "answer", "target": "documents"},
            ],
        }

        with self.assertRaisesRegex(ValidationError, "must not contain cycles"):
            PipelineDefinition.model_validate(invalid_pipeline)

    def test_rejects_invalid_node_configuration(self) -> None:
        invalid_pipeline = {
            **self.pipeline,
            "nodes": [
                self.pipeline["nodes"][0],
                {
                    **self.pipeline["nodes"][1],
                    "config": {"responseFormat": "html"},
                },
            ],
        }

        with self.assertRaises(ValidationError):
            PipelineDefinition.model_validate(invalid_pipeline)


if __name__ == "__main__":
    unittest.main()
