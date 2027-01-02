import { MigrationInterface, QueryRunner } from 'typeorm';

/** MCP servers, the keys that may use them, and the log of tool calls. */
export class CreateMcpGateway1804900000000 implements MigrationInterface {
  name = 'CreateMcpGateway1804900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_servers" (
        "id" character varying NOT NULL,
        "tenant_id" character varying NOT NULL,
        "slug" character varying(32) NOT NULL,
        "name" character varying NOT NULL,
        "url" text NOT NULL,
        "auth_type" character varying NOT NULL DEFAULT 'none',
        "credentials_encrypted" text,
        "header_names" jsonb NOT NULL DEFAULT '[]',
        "tools" jsonb,
        "invalid_tools" jsonb NOT NULL DEFAULT '[]',
        "protocol_era" character varying,
        "tools_read_at" TIMESTAMP WITH TIME ZONE,
        "refresh_attempted_at" TIMESTAMP WITH TIME ZONE,
        "last_error" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_servers" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_mcp_servers_tenant_slug" UNIQUE ("tenant_id", "slug"),
        CONSTRAINT "FK_mcp_servers_tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "agent_mcp_servers" (
        "agent_id" character varying NOT NULL,
        "mcp_server_id" character varying NOT NULL,
        "enabled" boolean NOT NULL DEFAULT false,
        "allowed_tools" jsonb,
        CONSTRAINT "PK_agent_mcp_servers" PRIMARY KEY ("agent_id", "mcp_server_id"),
        CONSTRAINT "FK_agent_mcp_servers_agent" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_agent_mcp_servers_server" FOREIGN KEY ("mcp_server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_agent_mcp_servers_server" ON "agent_mcp_servers" ("mcp_server_id")`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_tool_calls" (
        "id" character varying NOT NULL,
        "tenant_id" character varying NOT NULL,
        "agent_id" character varying NOT NULL,
        "mcp_server_id" character varying,
        "server_slug" character varying NOT NULL,
        "tool" character varying NOT NULL,
        "status" character varying NOT NULL,
        "error" text,
        "duration_ms" integer NOT NULL,
        "timestamp" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_tool_calls" PRIMARY KEY ("id"),
        CONSTRAINT "FK_mcp_tool_calls_tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_mcp_tool_calls_agent" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_mcp_tool_calls_tenant" ON "mcp_tool_calls" ("tenant_id", "timestamp", "id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_mcp_tool_calls_agent" ON "mcp_tool_calls" ("agent_id", "timestamp", "id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_mcp_tool_calls_server" ON "mcp_tool_calls" ("tenant_id", "mcp_server_id", "timestamp", "id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_tool_calls"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "agent_mcp_servers"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_servers"`);
  }
}
